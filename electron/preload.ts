import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppConfig,
  ServerProfile,
  ServerTelemetry,
  SystemTelemetry,
  JavaInstallation,
  ConsoleLine,
  PlayerDetail,
  BackupEntry,
  AddonEntry,
  ModrinthProject,
  MapSnapshot,
  NetworkSettings,
  PlayitStatus,
  ScheduledTaskConfig,
  ServerEngine,
  ChunkPreloadOptions,
  ChunkPreloadEstimate,
  ChunkPreloadStatus,
  DimensionLocksConfig,
  DeleteServerResult,
} from '../src/types/server';

const api = {
  // Config & Servers
  getConfig: (): Promise<AppConfig> => ipcRenderer.invoke('config:get'),
  setActiveServer: (id: string | null): Promise<void> => ipcRenderer.invoke('config:setActiveServer', id),
  createServer: (input: {
    name: string;
    engine: ServerEngine;
    mcVersion: string;
    forgeVersion?: string;
    ramMinMb: number;
    ramMaxMb: number;
    crackedMode: boolean;
    port?: number;
    eulaAccepted: boolean;
  }): Promise<ServerProfile> => ipcRenderer.invoke('server:create', input),
  updateServer: (id: string, patch: Partial<ServerProfile>): Promise<ServerProfile | undefined> =>
    ipcRenderer.invoke('server:update', id, patch),
  deleteServer: (id: string, deleteFiles: boolean): Promise<DeleteServerResult> =>
    ipcRenderer.invoke('server:delete', id, deleteFiles),
  openServerFolder: (id: string): Promise<void> => ipcRenderer.invoke('server:openFolder', id),

  // Java & Versions
  detectJava: (): Promise<JavaInstallation[]> => ipcRenderer.invoke('java:detect'),
  installJava: (majorVersion: number): Promise<JavaInstallation> => ipcRenderer.invoke('java:install', majorVersion),
  getVersions: (engine: ServerEngine): Promise<string[]> => ipcRenderer.invoke('versions:list', engine),

  // Lifecycle & Console
  startServer: (id: string): Promise<void> => ipcRenderer.invoke('server:start', id),
  stopServer: (id: string): Promise<void> => ipcRenderer.invoke('server:stop', id),
  pauseServer: (id: string): Promise<void> => ipcRenderer.invoke('server:pause', id),
  resumeServer: (id: string): Promise<void> => ipcRenderer.invoke('server:resume', id),
  restartServer: (id: string): Promise<void> => ipcRenderer.invoke('server:restart', id),
  killServer: (id: string): Promise<void> => ipcRenderer.invoke('server:kill', id),
  sendCommand: (id: string, command: string): Promise<void> => ipcRenderer.invoke('server:command', id, command),
  getConsoleHistory: (id: string): Promise<ConsoleLine[]> => ipcRenderer.invoke('server:consoleHistory', id),

  // Chunk Pre-loader
  estimatePreload: (id: string, options: ChunkPreloadOptions): Promise<ChunkPreloadEstimate> =>
    ipcRenderer.invoke('preload:estimate', id, options),
  getPreloadStatus: (id: string): Promise<ChunkPreloadStatus | null> => ipcRenderer.invoke('preload:status', id),
  startPreload: (id: string, options: ChunkPreloadOptions): Promise<ChunkPreloadStatus> =>
    ipcRenderer.invoke('preload:start', id, options),
  pausePreload: (id: string): Promise<ChunkPreloadStatus | null> => ipcRenderer.invoke('preload:pause', id),
  resumePreload: (id: string): Promise<ChunkPreloadStatus | null> => ipcRenderer.invoke('preload:resume', id),
  cancelPreload: (id: string): Promise<ChunkPreloadStatus | null> => ipcRenderer.invoke('preload:cancel', id),
  installChunky: (id: string): Promise<{ installed: boolean; message: string }> =>
    ipcRenderer.invoke('preload:installChunky', id),

  // Dimension Locks
  updateDimensionLocks: (id: string, locks: DimensionLocksConfig): Promise<ServerProfile | undefined> =>
    ipcRenderer.invoke('dimensionLocks:update', id, locks),

  // Telemetry
  getAllTelemetry: (): Promise<{ servers: Record<string, ServerTelemetry>; system: SystemTelemetry }> =>
    ipcRenderer.invoke('telemetry:all'),

  // Properties
  getProperties: (id: string): Promise<Record<string, string>> => ipcRenderer.invoke('properties:get', id),
  saveProperties: (id: string, props: Record<string, string>): Promise<void> =>
    ipcRenderer.invoke('properties:save', id, props),

  // Players & Inventory
  getPlayers: (id: string): Promise<PlayerDetail[]> => ipcRenderer.invoke('players:list', id),
  playerAction: (
    id: string,
    action: {
      type:
        | 'whitelist_add'
        | 'whitelist_remove'
        | 'ban'
        | 'pardon'
        | 'kick'
        | 'op'
        | 'deop'
        | 'message'
        | 'gamemode'
        | 'give'
        | 'clear'
        | 'remove_slot'
        | 'tp';
      player: string;
      arg?: string;
      reason?: string;
      container?: 'inventory' | 'armor' | 'offhand' | 'ender';
      slot?: number;
      itemId?: string;
      currentCount?: number;
      removeAmount?: number | 'all';
      hasMeta?: boolean;
    }
  ): Promise<string> => ipcRenderer.invoke('players:action', id, action),

  // World Map & WebMap
  getMapSnapshot: (id: string, dimension: 'overworld' | 'nether' | 'end'): Promise<MapSnapshot> =>
    ipcRenderer.invoke('map:snapshot', id, dimension),
  getWebMapStatus: (): Promise<{ running: boolean; port: number }> => ipcRenderer.invoke('webmap:status'),

  // Backups
  listBackups: (id: string): Promise<BackupEntry[]> => ipcRenderer.invoke('backups:list', id),
  createBackup: (id: string): Promise<BackupEntry> => ipcRenderer.invoke('backups:create', id),
  restoreBackup: (id: string, backupId: string): Promise<void> => ipcRenderer.invoke('backups:restore', id, backupId),
  deleteBackup: (id: string, backupId: string): Promise<void> => ipcRenderer.invoke('backups:delete', id, backupId),

  // Addons (Plugins/Mods)
  listAddons: (id: string): Promise<AddonEntry[]> => ipcRenderer.invoke('addons:list', id),
  toggleAddon: (id: string, fileName: string): Promise<AddonEntry[]> => ipcRenderer.invoke('addons:toggle', id, fileName),
  deleteAddon: (id: string, fileName: string): Promise<AddonEntry[]> => ipcRenderer.invoke('addons:delete', id, fileName),
  importAddonFile: (id: string): Promise<AddonEntry[]> => ipcRenderer.invoke('addons:import', id),
  searchModrinth: (query: string, engine: ServerEngine, mcVersion: string): Promise<ModrinthProject[]> =>
    ipcRenderer.invoke('addons:searchModrinth', query, engine, mcVersion),
  installModrinthAddon: (id: string, projectId: string): Promise<AddonEntry[]> =>
    ipcRenderer.invoke('addons:installModrinth', id, projectId),

  // Network & DuckDNS
  updateNetwork: (patch: Partial<NetworkSettings>): Promise<NetworkSettings> =>
    ipcRenderer.invoke('network:update', patch),
  getNetworkInfo: (): Promise<{ localIp: string; publicIp: string | null }> => ipcRenderer.invoke('network:info'),
  syncDuckDns: (): Promise<{ ok: boolean; message: string; publicIp?: string }> =>
    ipcRenderer.invoke('network:syncDuckDns'),
  upnpForwardPort: (port: number): Promise<{ ok: boolean; message: string; gateway?: string }> =>
    ipcRenderer.invoke('network:upnpForward', port),
  checkPort: (port: number): Promise<{ open: boolean; message: string }> => ipcRenderer.invoke('network:checkPort', port),

  // playit.gg
  getPlayitStatus: (): Promise<PlayitStatus> => ipcRenderer.invoke('playit:status'),
  startPlayit: (): Promise<PlayitStatus> => ipcRenderer.invoke('playit:start'),
  stopPlayit: (): Promise<void> => ipcRenderer.invoke('playit:stop'),
  downloadPlayit: (): Promise<string> => ipcRenderer.invoke('playit:download'),
  openExternalUrl: (url: string): Promise<void> => ipcRenderer.invoke('app:openExternal', url),

  // Schedules
  upsertSchedule: (task: ScheduledTaskConfig): Promise<ScheduledTaskConfig[]> =>
    ipcRenderer.invoke('schedules:upsert', task),
  deleteSchedule: (taskId: string): Promise<ScheduledTaskConfig[]> => ipcRenderer.invoke('schedules:delete', taskId),

  // Events
  onConsoleLine: (cb: (line: ConsoleLine) => void) => {
    const listener = (_: unknown, line: ConsoleLine) => cb(line);
    ipcRenderer.on('event:consoleLine', listener);
    return () => {
      ipcRenderer.removeListener('event:consoleLine', listener);
    };
  },
  onDownloadProgress: (cb: (data: { label: string; percent: number }) => void) => {
    const listener = (_: unknown, data: { label: string; percent: number }) => cb(data);
    ipcRenderer.on('event:downloadProgress', listener);
    return () => {
      ipcRenderer.removeListener('event:downloadProgress', listener);
    };
  },
  onPreloadStatus: (cb: (status: ChunkPreloadStatus) => void) => {
    const listener = (_: unknown, status: ChunkPreloadStatus) => cb(status);
    ipcRenderer.on('event:preloadStatus', listener);
    return () => {
      ipcRenderer.removeListener('event:preloadStatus', listener);
    };
  },
  onConfigUpdated: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('event:configUpdated', listener);
    return () => {
      ipcRenderer.removeListener('event:configUpdated', listener);
    };
  },
};

contextBridge.exposeInMainWorld('localcraft', api);

export type LocalCraftAPI = typeof api;
