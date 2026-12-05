import net from 'node:net';
import type { ServerProfile } from '../../src/types/server';

export interface DecodedVarInt {
  value: number;
  bytesRead: number;
}

export function encodeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let temp = v & 0x7f;
    v >>>= 7;
    if (v !== 0) temp |= 0x80;
    bytes.push(temp);
  } while (v !== 0);
  return Buffer.from(bytes);
}

export function decodeVarInt(buf: Buffer, offset = 0): DecodedVarInt | null {
  let numRead = 0;
  let result = 0;
  while (true) {
    if (offset + numRead >= buf.length) return null;
    const read = buf[offset + numRead];
    result |= (read & 0x7f) << (7 * numRead);
    numRead++;
    if (numRead > 5) throw new Error('VarInt too big');
    if ((read & 0x80) === 0) {
      return { value: result, bytesRead: numRead };
    }
  }
}

export function encodeMcString(str: string): Buffer {
  const strBuf = Buffer.from(str, 'utf-8');
  return Buffer.concat([encodeVarInt(strBuf.length), strBuf]);
}

export function decodeMcString(buf: Buffer, offset: number): { value: string; nextOffset: number } | null {
  const len = decodeVarInt(buf, offset);
  if (!len) return null;
  const start = offset + len.bytesRead;
  const end = start + len.value;
  if (end > buf.length) return null;
  return { value: buf.subarray(start, end).toString('utf-8'), nextOffset: end };
}

export function buildMcPacket(packetId: number, payload: Buffer): Buffer {
  const body = Buffer.concat([encodeVarInt(packetId), payload]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}

interface ActiveProxy {
  server: net.Server;
  sockets: Set<net.Socket>;
  port: number;
  waking: boolean;
}

/**
 * Ultra-lightweight Minecraft Java Edition TCP Wake-on-Join proxy.
 * While a server is auto-paused/hibernating (0 MB Java RAM, 0% CPU), this listens on the
 * server's Minecraft port, replies to Server List Pings with a friendly "[Paused]" MOTD,
 * and immediately wakes up the real Minecraft server when any player clicks Join!
 */
export class SleepProxyService {
  private readonly proxies = new Map<string, ActiveProxy>();

  isListening(serverId: string): boolean {
    return this.proxies.has(serverId);
  }

  async start(
    profile: ServerProfile,
    maxPlayers: number,
    onWake: (serverId: string, playerName: string) => void
  ): Promise<void> {
    await this.stop(profile.id);

    const sockets = new Set<net.Socket>();
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      let buf = Buffer.alloc(0);
      let state: 'handshake' | 'status' | 'login' = 'handshake';
      let clientProtocol = 767;

      socket.setTimeout(8000, () => {
        socket.destroy();
      });
      socket.on('error', () => {
        socket.destroy();
      });

      socket.on('data', (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        if (buf.length > 16_384) {
          socket.destroy();
          return;
        }

        // Ignore legacy 1.6 SLP (0xFE) cleanly
        if (state === 'handshake' && buf.length > 0 && buf[0] === 0xfe) {
          socket.end();
          return;
        }

        try {
          while (buf.length > 0) {
            const pktLen = decodeVarInt(buf, 0);
            if (!pktLen) break;
            if (pktLen.value <= 0 || pktLen.value > 16_384) {
              socket.destroy();
              return;
            }
            const totalSize = pktLen.bytesRead + pktLen.value;
            if (buf.length < totalSize) break;

            const packetBody = buf.subarray(pktLen.bytesRead, totalSize);
            buf = buf.subarray(totalSize);

            const idVar = decodeVarInt(packetBody, 0);
            if (!idVar) continue;
            const packetId = idVar.value;
            let cursor = idVar.bytesRead;

            if (state === 'handshake' && packetId === 0x00) {
              const proto = decodeVarInt(packetBody, cursor);
              if (!proto) continue;
              clientProtocol = proto.value;
              cursor += proto.bytesRead;

              const addr = decodeMcString(packetBody, cursor);
              if (!addr) continue;
              cursor = addr.nextOffset;

              // Skip 2-byte unsigned short server port
              if (cursor + 2 > packetBody.length) continue;
              cursor += 2;

              const nextState = decodeVarInt(packetBody, cursor);
              if (!nextState) continue;

              if (nextState.value === 1) {
                state = 'status';
              } else if (nextState.value === 2 || nextState.value === 3) {
                state = 'login';
              } else {
                socket.end();
                return;
              }
            } else if (state === 'status') {
              if (packetId === 0x00) {
                const statusJson = JSON.stringify({
                  version: {
                    name: `LocalCraft Paused (${profile.mcVersion})`,
                    protocol: clientProtocol,
                  },
                  players: {
                    max: maxPlayers,
                    online: 0,
                    sample: [
                      {
                        name: 'Server is paused — join to wake it up!',
                        id: '00000000-0000-0000-0000-000000000000',
                      },
                    ],
                  },
                  description: {
                    text: '[Paused] ',
                    color: 'gold',
                    bold: true,
                    extra: [
                      {
                        text: `${profile.name} — Join to wake up server!`,
                        color: 'gray',
                        bold: false,
                      },
                    ],
                  },
                });
                socket.write(buildMcPacket(0x00, encodeMcString(statusJson)));
              } else if (packetId === 0x01) {
                // Ping -> echo exact 8-byte payload as Pong
                const pingPayload = packetBody.subarray(cursor);
                socket.write(buildMcPacket(0x01, pingPayload));
                socket.end();
                return;
              }
            } else if (state === 'login') {
              if (packetId === 0x00) {
                const nameRes = decodeMcString(packetBody, cursor);
                const playerName = nameRes?.value || 'A player';
                const disconnectJson = JSON.stringify({
                  text: `[LocalCraft] Waking up ${profile.name}...\n\n`,
                  color: 'gold',
                  bold: true,
                  extra: [
                    {
                      text: 'The server was paused to save CPU & RAM while empty.\n',
                      color: 'gray',
                      bold: false,
                    },
                    {
                      text: 'Starting up now — please reconnect in ~15 seconds!',
                      color: 'green',
                      bold: false,
                    },
                  ],
                });
                socket.write(buildMcPacket(0x00, encodeMcString(disconnectJson)));
                socket.end();

                const entry = this.proxies.get(profile.id);
                if (entry && !entry.waking) {
                  entry.waking = true;
                  onWake(profile.id, playerName);
                }
                return;
              }
            }
          }
        } catch {
          socket.destroy();
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      const onErr = (err: Error) => {
        server.removeListener('listening', onListen);
        reject(err);
      };
      const onListen = () => {
        server.removeListener('error', onErr);
        this.proxies.set(profile.id, { server, sockets, port: profile.port, waking: false });
        resolve();
      };
      server.once('error', onErr);
      server.once('listening', onListen);
      server.listen(profile.port, '0.0.0.0');
    });
  }

  async stop(serverId: string): Promise<void> {
    const entry = this.proxies.get(serverId);
    if (!entry) return;
    this.proxies.delete(serverId);
    await new Promise<void>((resolve) => {
      for (const sock of entry.sockets) {
        sock.destroy();
      }
      entry.sockets.clear();
      entry.server.close(() => resolve());
    });
  }

  async stopAll(): Promise<void> {
    const ids = Array.from(this.proxies.keys());
    await Promise.all(ids.map((id) => this.stop(id)));
  }
}
