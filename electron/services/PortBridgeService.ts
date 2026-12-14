import net from 'node:net';

/**
 * Lightweight local TCP port bridge.
 * When a server runs on a non-default port (e.g. 25566) and port 25565 is free,
 * this automatically forwards 127.0.0.1:25565 -> 127.0.0.1:<targetPort> so
 * default playit.gg Minecraft tunnels (pointing to 127.0.0.1:25565) just work.
 */
export class PortBridgeService {
  private server: net.Server | null = null;
  private activeSourcePort: number | null = null;
  private activeTargetPort: number | null = null;
  private activeServerId: string | null = null;

  getInfo(): { active: boolean; sourcePort: number | null; targetPort: number | null; serverId: string | null } {
    return {
      active: this.server !== null,
      sourcePort: this.activeSourcePort,
      targetPort: this.activeTargetPort,
      serverId: this.activeServerId,
    };
  }

  async startBridge(serverId: string, sourcePort: number, targetPort: number): Promise<boolean> {
    if (sourcePort === targetPort) return false;
    if (this.server && this.activeServerId === serverId && this.activeTargetPort === targetPort) {
      return true;
    }
    this.stop();

    return new Promise<boolean>((resolve) => {
      const srv = net.createServer((clientSocket) => {
        const targetSocket = net.createConnection({ host: '127.0.0.1', port: targetPort });
        clientSocket.pipe(targetSocket);
        targetSocket.pipe(clientSocket);

        const cleanup = () => {
          clientSocket.destroy();
          targetSocket.destroy();
        };
        clientSocket.on('error', cleanup);
        targetSocket.on('error', cleanup);
      });

      srv.once('error', () => {
        // Port 25565 is already bound (e.g. by another MC server) — skip silently
        resolve(false);
      });

      srv.listen(sourcePort, '127.0.0.1', () => {
        this.server = srv;
        this.activeSourcePort = sourcePort;
        this.activeTargetPort = targetPort;
        this.activeServerId = serverId;
        resolve(true);
      });
    });
  }

  stopForServer(serverId: string): void {
    if (this.activeServerId === serverId) {
      this.stop();
    }
  }

  stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this.activeSourcePort = null;
    this.activeTargetPort = null;
    this.activeServerId = null;
  }
}
