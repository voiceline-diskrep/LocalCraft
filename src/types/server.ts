export type ServerEngine = 'vanilla' | 'paper' | 'forge' | 'fabric';

export type ServerStatus = 'offline' | 'starting' | 'online' | 'paused' | 'stopping' | 'crashed';

export type AutoPauseMode = 'hibernate' | 'tick_freeze';

export interface DimensionLockRule {
  locked: boolean;
  /** ISO timestamp when this dimension automatically unlocks, or null for manual unlock */
  unlockAt: string | null;
}

export interface DimensionLocksConfig {
  nether: DimensionLockRule;
  end: DimensionLockRule;
  bypassOps: boolean;
}

export interface ServerProfile {
  id: string;
  name: string;
  engine: ServerEngine;
  mcVersion: string;
  forgeVersion?: string;
  javaPath: string;
  ramMinMb: number;
  ramMaxMb: number;
  useAikarsFlags: boolean;
  crackedMode: boolean;
  port: number;
  rconPort: number;
  rconPassword: string;
  directory: string;
  autoRestart: boolean;
  alwaysOn?: boolean;
  autoPauseEnabled?: boolean;
  autoPauseSeconds?: number;
  autoPauseMode?: AutoPauseMode;
  dimensionLocks?: DimensionLocksConfig;
  createdAt: string;
}

export interface NetworkSettings {
  connectionMode: 'playit' | 'duckdns';
  playitAddress: string;
  playitMapAddress: string;
  autoStartPlayit: boolean;
  duckDnsDomain: string;
  duckDnsToken: string;
  autoUpdateDuckDns: boolean;
  autoPortForwardUpnp: boolean;
  webMapEnabled: boolean;
  webMapPort: number;
  webMapPin: string;
}

export interface PlayitStatus {
  installed: boolean;
  running: boolean;
  state: 'stopped' | 'starting' | 'needs_claim' | 'connected';
  claimUrl: string | null;
  detectedAddress: string | null;
  logs: string[];
}

export interface ScheduledTaskConfig {
  id: string;
  serverId: string;
  type: 'backup' | 'restart';
  intervalMinutes: number;
  enabled: boolean;
  keepLastBackups?: number;
  lastRunAt?: string;
}

export interface AppConfig {
  servers: ServerProfile[];
  activeServerId: string | null;
  network: NetworkSettings;
  schedules: ScheduledTaskConfig[];
}

export interface ServerTelemetry {
  serverId: string;
  status: ServerStatus;
  pid: number | null;
  cpuPercent: number;
  ramUsedMb: number;
  ramMaxMb: number;
  uptimeSeconds: number;
  storageBytes: number;
  tps: number | null;
  mspt: number | null;
  onlinePlayers: string[];
  maxPlayers: number;
  idleSeconds: number | null;
  autoPauseInSeconds: number | null;
  pausedReason: string | null;
  preloading: boolean;
}

export interface ChunkPreloadOptions {
  dimension: 'overworld' | 'nether' | 'end';
  radiusBlocks: number;
  centerX?: number;
  centerZ?: number;
  kickPlayers: boolean;
}

export interface ChunkPreloadEstimate {
  dimension: 'overworld' | 'nether' | 'end';
  radiusBlocks: number;
  centerX: number;
  centerZ: number;
  totalChunks: number;
  alreadyGenerated: number;
  remainingChunks: number;
  estimatedDiskMb: number;
  estimatedSeconds: number;
  totalCores: number;
  chunkyInstalled: boolean;
  chunkySupported: boolean;
  engineMode: 'chunky' | 'native';
}

export interface ChunkPreloadStatus {
  serverId: string;
  running: boolean;
  paused: boolean;
  engineMode: 'chunky' | 'native';
  dimension: 'overworld' | 'nether' | 'end';
  radiusBlocks: number;
  centerX: number;
  centerZ: number;
  totalChunks: number;
  doneChunks: number;
  skippedChunks: number;
  percent: number;
  chunksPerSecond: number;
  etaSeconds: number | null;
  coresUsed: number;
  totalCores: number;
  kickPlayers: boolean;
  kickedCount: number;
  startedAt: number | null;
  message: string;
  error?: string | null;
}

export interface DeleteServerResult {
  ok: boolean;
  deletedFiles: boolean;
  warning?: string;
}

export interface SystemTelemetry {
  totalRamMb: number;
  freeRamMb: number;
  usedRamMb: number;
  cpuCount: number;
}

export interface JavaInstallation {
  majorVersion: number;
  versionString: string;
  path: string;
  source: 'system' | 'localcraft';
}

export interface ConsoleLine {
  serverId: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'CMD';
  text: string;
}

export interface InventoryItem {
  slot: number;
  id: string;
  count: number;
  displayName?: string;
  enchantments?: Array<{ id: string; level: number }>;
  damage?: number;
  maxDamage?: number;
}

export interface PlayerDetail {
  uuid: string;
  name: string;
  online: boolean;
  whitelisted: boolean;
  op: boolean;
  banned: boolean;
  banReason?: string;
  gamemode: 'survival' | 'creative' | 'adventure' | 'spectator' | string;
  health: number;
  food: number;
  xpLevel: number;
  dimension: string;
  position: { x: number; y: number; z: number };
  inventory: InventoryItem[];
  armor: InventoryItem[];
  offhand: InventoryItem | null;
  enderChest: InventoryItem[];
}

export interface BackupEntry {
  id: string;
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAt: string;
}

export interface AddonEntry {
  fileName: string;
  name: string;
  enabled: boolean;
  sizeBytes: number;
  type: 'plugin' | 'mod';
}

export interface ModrinthProject {
  project_id: string;
  slug: string;
  title: string;
  description: string;
  downloads: number;
  icon_url?: string;
  versions: string[];
}

export interface MapRegionTile {
  rx: number;
  rz: number;
  mtime: number;
  /** Base64 PNG of 512x512 top-down terrain pixels */
  pngBase64: string;
  /** 32x32 boolean array (1024 entries) indicating generated chunks */
  chunks: number[];
}

export interface MapSnapshot {
  dimension: 'overworld' | 'nether' | 'end';
  regions: MapRegionTile[];
  players: Array<{
    name: string;
    uuid: string;
    x: number;
    y: number;
    z: number;
    dimension: string;
    online: boolean;
  }>;
  spawn: { x: number; z: number };
}
