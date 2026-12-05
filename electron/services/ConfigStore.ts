import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import type {
  AppConfig,
  DimensionLocksConfig,
  NetworkSettings,
  ScheduledTaskConfig,
  ServerProfile,
} from '../../src/types/server';

export function createDefaultDimensionLocks(): DimensionLocksConfig {
  return {
    nether: { locked: false, unlockAt: null },
    end: { locked: false, unlockAt: null },
    bypassOps: false,
  };
}

export function normalizeServerProfile(raw: ServerProfile): ServerProfile {
  const locks = raw.dimensionLocks;
  return {
    ...raw,
    alwaysOn: raw.alwaysOn ?? false,
    autoPauseEnabled: raw.autoPauseEnabled ?? true,
    autoPauseSeconds: typeof raw.autoPauseSeconds === 'number' && raw.autoPauseSeconds >= 15 ? raw.autoPauseSeconds : 60,
    autoPauseMode: raw.autoPauseMode ?? 'hibernate',
    dimensionLocks: {
      nether: {
        locked: locks?.nether?.locked ?? false,
        unlockAt: locks?.nether?.unlockAt ?? null,
      },
      end: {
        locked: locks?.end?.locked ?? false,
        unlockAt: locks?.end?.unlockAt ?? null,
      },
      bypassOps: locks?.bypassOps ?? false,
    },
  };
}

const DEFAULT_NETWORK: NetworkSettings = {
  connectionMode: 'duckdns',
  playitAddress: '',
  playitMapAddress: '',
  autoStartPlayit: true,
  duckDnsDomain: '',
  duckDnsToken: '',
  autoUpdateDuckDns: true,
  autoPortForwardUpnp: true,
  webMapEnabled: false,
  webMapPort: 8123,
  webMapPin: '',
};

export class ConfigStore {
  private readonly baseDir: string;
  private readonly configPath: string;
  public readonly serversDir: string;
  public readonly runtimesDir: string;
  public readonly backupsDir: string;
  private config: AppConfig;

  constructor(customBaseDir?: string) {
    this.baseDir = customBaseDir || path.join(os.homedir(), 'AppData', 'Roaming', 'LocalCraft');
    this.configPath = path.join(this.baseDir, 'config.json');
    this.serversDir = path.join(this.baseDir, 'servers');
    this.runtimesDir = path.join(this.baseDir, 'runtimes');
    this.backupsDir = path.join(this.baseDir, 'backups');

    fs.mkdirSync(this.baseDir, { recursive: true });
    fs.mkdirSync(this.serversDir, { recursive: true });
    fs.mkdirSync(this.runtimesDir, { recursive: true });
    fs.mkdirSync(this.backupsDir, { recursive: true });

    this.config = this.load();
  }

  private load(): AppConfig {
    if (fs.existsSync(this.configPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf-8')) as Partial<AppConfig>;
        const servers = (raw.servers ?? []).map(normalizeServerProfile);
        return {
          servers,
          activeServerId: raw.activeServerId ?? (servers[0]?.id ?? null),
          network: { ...DEFAULT_NETWORK, ...(raw.network ?? {}) },
          schedules: raw.schedules ?? [],
        };
      } catch {
        // Fallback to clean config if corrupted
      }
    }
    return {
      servers: [],
      activeServerId: null,
      network: { ...DEFAULT_NETWORK },
      schedules: [],
    };
  }

  private save(): void {
    fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf-8');
  }

  getConfig(): AppConfig {
    return this.config;
  }

  getServers(): ServerProfile[] {
    return this.config.servers;
  }

  getServer(id: string): ServerProfile | undefined {
    return this.config.servers.find((s) => s.id === id);
  }

  getNextAvailablePorts(): { port: number; rconPort: number } {
    const usedPorts = new Set(this.config.servers.map((s) => s.port));
    const usedRcon = new Set(this.config.servers.map((s) => s.rconPort));

    let port = 25565;
    while (usedPorts.has(port)) port++;

    let rconPort = 25575;
    while (usedRcon.has(rconPort) || rconPort === port) rconPort++;

    return { port, rconPort };
  }

  addServer(profile: ServerProfile): ServerProfile {
    const normalized = normalizeServerProfile(profile);
    this.config.servers.push(normalized);
    if (!this.config.activeServerId) {
      this.config.activeServerId = normalized.id;
    }
    this.save();
    return normalized;
  }

  updateServer(id: string, patch: Partial<ServerProfile>): ServerProfile | undefined {
    const idx = this.config.servers.findIndex((s) => s.id === id);
    if (idx === -1) return undefined;
    this.config.servers[idx] = normalizeServerProfile({ ...this.config.servers[idx], ...patch });
    this.save();
    return this.config.servers[idx];
  }

  deleteServer(id: string): boolean {
    const before = this.config.servers.length;
    this.config.servers = this.config.servers.filter((s) => s.id !== id);
    this.config.schedules = this.config.schedules.filter((t) => t.serverId !== id);
    if (this.config.activeServerId === id) {
      this.config.activeServerId = this.config.servers[0]?.id ?? null;
    }
    this.save();
    return this.config.servers.length < before;
  }

  setActiveServer(id: string | null): void {
    this.config.activeServerId = id;
    this.save();
  }

  updateNetwork(patch: Partial<NetworkSettings>): NetworkSettings {
    this.config.network = { ...this.config.network, ...patch };
    this.save();
    return this.config.network;
  }

  upsertSchedule(task: ScheduledTaskConfig): ScheduledTaskConfig[] {
    const idx = this.config.schedules.findIndex((t) => t.id === task.id);
    if (idx === -1) {
      this.config.schedules.push(task);
    } else {
      this.config.schedules[idx] = task;
    }
    this.save();
    return this.config.schedules;
  }

  deleteSchedule(taskId: string): ScheduledTaskConfig[] {
    this.config.schedules = this.config.schedules.filter((t) => t.id !== taskId);
    this.save();
    return this.config.schedules;
  }

  static generatePassword(length = 16): string {
    return crypto.randomBytes(length).toString('hex').slice(0, length);
  }
}
