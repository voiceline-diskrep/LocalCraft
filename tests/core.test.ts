import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { describe, it, expect, afterEach } from 'vitest';
import { getRequiredJavaMajor } from '../electron/services/JavaManager';
import { isSupportedMcVersion } from '../electron/services/EngineDownloader';
import { PropertiesService } from '../electron/services/PropertiesService';
import { ConfigStore } from '../electron/services/ConfigStore';
import { AddonService } from '../electron/services/AddonService';
import { PortBridgeService } from '../electron/services/PortBridgeService';
import {
  parseSnbt,
  parseItemArray,
  parseEquipmentCompound,
  resolveMcSlotName,
  toNamespacedItemId,
} from '../electron/services/PlayerService';
import { extractPaletteBlockName } from '../electron/services/MapService';
import {
  SleepProxyService,
  encodeVarInt,
  decodeVarInt,
  encodeMcString,
  buildMcPacket,
} from '../electron/services/SleepProxyService';
import {
  isDimensionLockActive,
  isDimensionLockExpired,
  formatLockCountdown,
} from '../electron/services/DimensionLockService';
import {
  buildSpiralBatches,
  parseChunkyProgressLine,
  formatEtaShort,
} from '../electron/services/ChunkPreloadService';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localcraft-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('JavaManager', () => {
  it('maps Minecraft versions to required Java major versions', () => {
    expect(getRequiredJavaMajor('1.16.5')).toBe(8);
    expect(getRequiredJavaMajor('1.18.2')).toBe(17);
    expect(getRequiredJavaMajor('1.20.1')).toBe(17);
    expect(getRequiredJavaMajor('1.20.4')).toBe(17);
    expect(getRequiredJavaMajor('1.20.5')).toBe(21);
    expect(getRequiredJavaMajor('1.21.4')).toBe(21);
    expect(getRequiredJavaMajor('26.3')).toBe(25);
  });

  it('supports both 1.16.5+ and 26.x release versions', () => {
    expect(isSupportedMcVersion('1.16.4')).toBe(false);
    expect(isSupportedMcVersion('1.16.5')).toBe(true);
    expect(isSupportedMcVersion('1.21.4')).toBe(true);
    expect(isSupportedMcVersion('26.1')).toBe(true);
    expect(isSupportedMcVersion('26.3')).toBe(true);
  });
});

describe('PropertiesService', () => {
  it('toggles online-mode for cracked/premium and preserves comments', () => {
    const dir = makeTempDir();
    const svc = new PropertiesService();
    fs.writeFileSync(
      path.join(dir, 'server.properties'),
      '#Custom Comment\nonline-mode=true\nserver-port=25565\nmotd=Hello\n',
      'utf-8'
    );

    svc.save(dir, { 'online-mode': 'false', 'server-port': '25566' });
    const raw = fs.readFileSync(path.join(dir, 'server.properties'), 'utf-8');
    expect(raw).toContain('#Custom Comment');

    const parsed = svc.read(dir);
    expect(parsed['online-mode']).toBe('false');
    expect(parsed['server-port']).toBe('25566');
    expect(parsed['motd']).toBe('Hello');
  });
});

describe('ConfigStore', () => {
  it('assigns unique non-conflicting ports for multiple servers', () => {
    const dir = makeTempDir();
    const store = new ConfigStore(dir);

    const first = store.getNextAvailablePorts();
    expect(first).toEqual({ port: 25565, rconPort: 25575 });

    store.addServer({
      id: 'srv-1',
      name: 'Server 1',
      engine: 'paper',
      mcVersion: '1.21.1',
      javaPath: 'java',
      ramMinMb: 1024,
      ramMaxMb: 2048,
      useAikarsFlags: true,
      crackedMode: false,
      port: 25565,
      rconPort: 25575,
      rconPassword: 'secret',
      directory: path.join(dir, 'servers', 'srv-1'),
      autoRestart: false,
      createdAt: new Date().toISOString(),
    });

    const second = store.getNextAvailablePorts();
    expect(second).toEqual({ port: 25566, rconPort: 25576 });
  });

  it('defaults fresh installs to DuckDNS with auto-sync and UPnP port forwarding enabled', () => {
    const dir = makeTempDir();
    const store = new ConfigStore(dir);
    const net = store.getConfig().network;

    expect(net.connectionMode).toBe('duckdns');
    expect(net.autoUpdateDuckDns).toBe(true);
    expect(net.autoPortForwardUpnp).toBe(true);
  });
});

describe('AddonService', () => {
  it('uses mods directory for Fabric servers', () => {
    const dir = makeTempDir();
    const modsDir = path.join(dir, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'fabric-api.jar'), 'dummy');

    const svc = new AddonService();
    const list = svc.listAddons({
      id: 'fab-1',
      name: 'Fabric 26.3',
      engine: 'fabric',
      mcVersion: '26.3',
      javaPath: 'java',
      ramMinMb: 1024,
      ramMaxMb: 2048,
      useAikarsFlags: false,
      crackedMode: false,
      port: 25565,
      rconPort: 25575,
      rconPassword: 'pw',
      directory: dir,
      autoRestart: false,
      createdAt: new Date().toISOString(),
    });

    expect(list).toHaveLength(1);
    expect(list[0].type).toBe('mod');
    expect(list[0].name).toBe('fabric-api');
  });
});

describe('PortBridgeService', () => {
  it('forwards TCP traffic from source port to target port', async () => {
    const echoServer = net.createServer((sock) => sock.on('data', (d) => sock.write(d)));
    await new Promise<void>((resolve) => echoServer.listen(0, '127.0.0.1', resolve));
    const targetPort = (echoServer.address() as net.AddressInfo).port;

    const bridge = new PortBridgeService();
    const bridgePort = targetPort + 1000 < 65000 ? targetPort + 1000 : targetPort - 1000;
    const started = await bridge.startBridge('srv-test', bridgePort, targetPort);
    expect(started).toBe(true);

    const echoed = await new Promise<string>((resolve, reject) => {
      const client = net.createConnection({ host: '127.0.0.1', port: bridgePort }, () => {
        client.write('hello-mc');
      });
      client.on('data', (d) => {
        client.destroy();
        resolve(d.toString('utf-8'));
      });
      client.on('error', reject);
    });

    expect(echoed).toBe('hello-mc');
    bridge.stop();
    echoServer.close();
  });
});

describe('Minecraft 26.3 SNBT & Map Palette Parsing', () => {
  it('parses live RCON SNBT for 1.20.5-26.3 Inventory and equipment compounds', () => {
    const rawInv = parseSnbt(
      '[{Slot: 0b, count: 1, id: "minecraft:diamond_sword", components: {"minecraft:custom_name": \'"Zombie Slayer"\', "minecraft:enchantments": {"minecraft:sharpness": 5}}}, {Slot: 1b, count: 16, id: "minecraft:cooked_beef"}]'
    );
    const items = parseItemArray(rawInv);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      slot: 0,
      id: 'diamond_sword',
      count: 1,
      displayName: 'Zombie Slayer',
      enchantments: [{ id: 'sharpness', level: 5 }],
    });
    expect(items[1]).toMatchObject({ slot: 1, id: 'cooked_beef', count: 16 });

    const rawEq = parseSnbt(
      '{head: {count: 1, id: "minecraft:iron_helmet"}, offhand: {count: 1, id: "minecraft:shield"}}'
    );
    const eq = parseEquipmentCompound(rawEq);
    expect(eq.armor).toHaveLength(1);
    expect(eq.armor[0]).toMatchObject({ slot: 103, id: 'iron_helmet', count: 1 });
    expect(eq.offhand).toMatchObject({ slot: -106, id: 'shield', count: 1 });
  });

  it('extracts block names from both MC 1.16-1.21 and MC 26.3 chunk palettes', () => {
    expect(extractPaletteBlockName({ Name: 'minecraft:grass_block' })).toBe('minecraft:grass_block');
    expect(extractPaletteBlockName({ '': 'minecraft:stone' })).toBe('minecraft:stone');
    expect(extractPaletteBlockName({ id: 'minecraft:wildflowers', properties: { facing: 'north' } })).toBe('minecraft:wildflowers');
    expect(extractPaletteBlockName('minecraft:water')).toBe('minecraft:water');
  });
});

describe('Individual Item Slot Removal', () => {
  it('maps inventory, hotbar, armor, offhand, and ender chest slots to exact MC /item slot names', () => {
    expect(resolveMcSlotName('inventory', 0)).toBe('hotbar.0');
    expect(resolveMcSlotName('inventory', 8)).toBe('hotbar.8');
    expect(resolveMcSlotName('inventory', 9)).toBe('inventory.0');
    expect(resolveMcSlotName('inventory', 35)).toBe('inventory.26');
    expect(resolveMcSlotName('armor', 103)).toBe('armor.head');
    expect(resolveMcSlotName('armor', 102)).toBe('armor.chest');
    expect(resolveMcSlotName('armor', 101)).toBe('armor.legs');
    expect(resolveMcSlotName('armor', 100)).toBe('armor.feet');
    expect(resolveMcSlotName('offhand', -106)).toBe('weapon.offhand');
    expect(resolveMcSlotName('ender', 0)).toBe('enderchest.0');
    expect(resolveMcSlotName('ender', 26)).toBe('enderchest.26');
    expect(resolveMcSlotName('inventory', 99)).toBeNull();
  });

  it('preserves modded item namespaces and prepends minecraft: to vanilla IDs', () => {
    expect(toNamespacedItemId('diamond_sword')).toBe('minecraft:diamond_sword');
    expect(toNamespacedItemId('zombiehorde:sticky_grenade')).toBe('zombiehorde:sticky_grenade');
  });
});

describe('Dimension Lock Scheduling', () => {
  it('evaluates active, manual, and expired scheduled locks accurately', () => {
    const now = 1_700_000_000_000;
    const future = new Date(now + 3_600_000).toISOString();
    const past = new Date(now - 10_000).toISOString();

    expect(isDimensionLockActive({ locked: false, unlockAt: future }, now)).toBe(false);
    expect(isDimensionLockActive({ locked: true, unlockAt: null }, now)).toBe(true);
    expect(isDimensionLockActive({ locked: true, unlockAt: future }, now)).toBe(true);
    expect(isDimensionLockActive({ locked: true, unlockAt: past }, now)).toBe(false);
    expect(isDimensionLockExpired({ locked: true, unlockAt: past }, now)).toBe(true);
    expect(isDimensionLockExpired({ locked: true, unlockAt: future }, now)).toBe(false);
    expect(formatLockCountdown(future, now)).toBe('1h 0m 0s');
    expect(formatLockCountdown(null, now)).toBe('Manual unlock');
  });
});

describe('Chunk Pre-loader Engine', () => {
  it('generates center-outward spiral batches covering the full radius', () => {
    const batches = buildSpiralBatches(0, 0, 4, 4);
    const totalChunks = batches.reduce((acc, b) => acc + b.chunkCount, 0);
    // [-4..+4] => 9 x 9 = 81 chunks total
    expect(totalChunks).toBe(81);
    // First batch should be closest to origin (0,0)
    const firstMidX = (batches[0].cx1 + batches[0].cx2) / 2;
    const firstMidZ = (batches[0].cz1 + batches[0].cz2) / 2;
    const last = batches[batches.length - 1];
    const lastMidX = (last.cx1 + last.cx2) / 2;
    const lastMidZ = (last.cz1 + last.cz2) / 2;
    expect(firstMidX ** 2 + firstMidZ ** 2).toBeLessThanOrEqual(lastMidX ** 2 + lastMidZ ** 2);
  });

  it('parses Chunky progress and completion console output', () => {
    const running = parseChunkyProgressLine(
      '[16:12:01] [Worker/INFO]: [Chunky] Task running for minecraft:overworld. Processed: 1,420 chunks (24.5%), ETA: 0:02:15, Rate: 62.4 cps, Current: (12, -8)'
    );
    expect(running).toEqual({
      type: 'progress',
      processed: 1420,
      percent: 24.5,
      etaSeconds: 135,
      cps: 62.4,
    });

    const done = parseChunkyProgressLine(
      '[16:14:00] [Worker/INFO]: [Chunky] Task finished for minecraft:overworld. Processed: 5,808 chunks (100.00%), Total time: 0:01:42'
    );
    expect(done).toMatchObject({ type: 'finished', processed: 5808, percent: 100, etaSeconds: 0 });
    expect(formatEtaShort(135)).toBe('2m 15s');
  });
});

describe('SleepProxyService (Auto-Pause Wake-on-Join)', () => {
  it('encodes & decodes Minecraft VarInts cleanly', () => {
    for (const n of [0, 1, 127, 128, 767, 25565, 2097151]) {
      const encoded = encodeVarInt(n);
      const decoded = decodeVarInt(encoded, 0);
      expect(decoded?.value).toBe(n);
      expect(decoded?.bytesRead).toBe(encoded.length);
    }
  });

  it('answers Server List Pings and triggers Wake-on-Join on Login packet', async () => {
    const proxy = new SleepProxyService();
    const testPort = 39565;
    let wokenBy: { serverId: string; player: string } | null = null;

    await proxy.start(
      {
        id: 'srv-sleep',
        name: 'Laptop SMP',
        engine: 'fabric',
        mcVersion: '26.3',
        javaPath: 'java',
        ramMinMb: 1024,
        ramMaxMb: 2048,
        useAikarsFlags: false,
        crackedMode: true,
        port: testPort,
        rconPort: 39575,
        rconPassword: 'pw',
        directory: os.tmpdir(),
        autoRestart: false,
        createdAt: new Date().toISOString(),
      },
      20,
      (serverId, player) => {
        wokenBy = { serverId, player };
      }
    );

    try {
      // 1. Send Login Handshake (nextState = 2) + Login Start ("RSL1310")
      const handshakePayload = Buffer.concat([
        encodeVarInt(767),
        encodeMcString('127.0.0.1'),
        Buffer.from([(testPort >> 8) & 0xff, testPort & 0xff]),
        encodeVarInt(2),
      ]);
      const loginPayload = encodeMcString('RSL1310');

      const replyBuf = await new Promise<Buffer>((resolve, reject) => {
        const sock = net.createConnection({ host: '127.0.0.1', port: testPort }, () => {
          sock.write(Buffer.concat([buildMcPacket(0x00, handshakePayload), buildMcPacket(0x00, loginPayload)]));
        });
        const chunks: Buffer[] = [];
        sock.on('data', (c) => chunks.push(c));
        sock.on('end', () => resolve(Buffer.concat(chunks)));
        sock.on('error', reject);
      });

      const replyText = replyBuf.toString('utf-8');
      expect(replyText).toContain('Waking up Laptop SMP');
      expect(wokenBy).toEqual({ serverId: 'srv-sleep', player: 'RSL1310' });
    } finally {
      await proxy.stop('srv-sleep');
    }
  });
});

describe('ConfigStore Server Deletion & Power Defaults', () => {
  it('defaults new servers to 60s auto-pause and deletes server profiles cleanly', () => {
    const dir = makeTempDir();
    const store = new ConfigStore(dir);
    const added = store.addServer({
      id: 'srv-del',
      name: 'Temp Server',
      engine: 'fabric',
      mcVersion: '26.3',
      javaPath: 'java',
      ramMinMb: 1024,
      ramMaxMb: 2048,
      useAikarsFlags: false,
      crackedMode: true,
      port: 25565,
      rconPort: 25575,
      rconPassword: 'pw',
      directory: path.join(dir, 'temp'),
      autoRestart: false,
      createdAt: new Date().toISOString(),
    });

    expect(added.autoPauseEnabled).toBe(true);
    expect(added.autoPauseSeconds).toBe(60);
    expect(added.autoPauseMode).toBe('hibernate');
    expect(added.dimensionLocks?.nether.locked).toBe(false);
    expect(added.dimensionLocks?.end.locked).toBe(false);

    expect(store.deleteServer('srv-del')).toBe(true);
    expect(store.getServers()).toHaveLength(0);
    expect(store.getConfig().activeServerId).toBeNull();
  });
});
