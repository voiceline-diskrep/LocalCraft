import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nbt from 'prismarine-nbt';
import type {
  ChunkPreloadEstimate,
  ChunkPreloadOptions,
  ChunkPreloadStatus,
  ConsoleLine,
  ServerProfile,
} from '../../src/types/server';
import type { ServerProcessManager } from './ServerProcessManager';
import type { MapService } from './MapService';
import type { AddonService } from './AddonService';

export interface ChunkBatch {
  cx1: number;
  cz1: number;
  cx2: number;
  cz2: number;
  chunkCount: number;
}

export async function readWorldSpawn3D(serverDir: string): Promise<{ x: number; y: number; z: number }> {
  const levelDat = path.join(serverDir, 'world', 'level.dat');
  if (!fs.existsSync(levelDat)) return { x: 0, y: 80, z: 0 };
  try {
    const { parsed } = await nbt.parse(fs.readFileSync(levelDat));
    const root = nbt.simplify(parsed) as Record<string, unknown>;
    const data = (root.Data as Record<string, unknown>) ?? root;
    if (typeof data.SpawnX === 'number' && typeof data.SpawnZ === 'number') {
      const y = typeof data.SpawnY === 'number' && data.SpawnY > -64 ? data.SpawnY : 80;
      return { x: Math.round(data.SpawnX), y: Math.round(y), z: Math.round(data.SpawnZ) };
    }
    const spawn = data.spawn as { pos?: number[] } | undefined;
    if (spawn && Array.isArray(spawn.pos) && spawn.pos.length >= 3) {
      return {
        x: Math.round(Number(spawn.pos[0]) || 0),
        y: Math.round(Number(spawn.pos[1]) || 80),
        z: Math.round(Number(spawn.pos[2]) || 0),
      };
    }
  } catch {
    // ignore corrupted/locked level.dat
  }
  return { x: 0, y: 80, z: 0 };
}

export function formatEtaShort(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return 'calculating...';
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(rem).padStart(2, '0')}s`;
  return `${rem}s`;
}

/**
 * Generates an outward square spiral of multi-chunk tiles covering
 * [centerCx - radiusChunks .. centerCx + radiusChunks] x [centerCz - radiusChunks .. centerCz + radiusChunks].
 */
export function buildSpiralBatches(
  centerCx: number,
  centerCz: number,
  radiusChunks: number,
  batchSide: number
): ChunkBatch[] {
  const minCx = centerCx - radiusChunks;
  const maxCx = centerCx + radiusChunks;
  const minCz = centerCz - radiusChunks;
  const maxCz = centerCz + radiusChunks;
  const side = Math.max(1, Math.min(12, batchSide));

  const batches: Array<ChunkBatch & { dist: number }> = [];
  for (let cz = minCz; cz <= maxCz; cz += side) {
    const cz2 = Math.min(maxCz, cz + side - 1);
    for (let cx = minCx; cx <= maxCx; cx += side) {
      const cx2 = Math.min(maxCx, cx + side - 1);
      const midX = (cx + cx2) / 2;
      const midZ = (cz + cz2) / 2;
      const dist = (midX - centerCx) ** 2 + (midZ - centerCz) ** 2;
      const chunkCount = (cx2 - cx + 1) * (cz2 - cz + 1);
      batches.push({ cx1: cx, cz1: cz, cx2, cz2, chunkCount, dist });
    }
  }

  // Sort from center outward so spawn & nearby regions finish first
  batches.sort((a, b) => a.dist - b.dist);
  return batches.map(({ cx1, cz1, cx2, cz2, chunkCount }) => ({ cx1, cz1, cx2, cz2, chunkCount }));
}

/**
 * Scans ONLY the 4 KB headers of existing .mca region files overlapping the target chunk box.
 * Returns the set of `"cx,cz"` keys that already exist on disk.
 */
export function scanExistingChunksInBox(
  regionDir: string,
  minCx: number,
  maxCx: number,
  minCz: number,
  maxCz: number
): Set<string> {
  const existing = new Set<string>();
  if (!fs.existsSync(regionDir)) return existing;

  const minRx = Math.floor(minCx / 32);
  const maxRx = Math.floor(maxCx / 32);
  const minRz = Math.floor(minCz / 32);
  const maxRz = Math.floor(maxCz / 32);

  for (let rx = minRx; rx <= maxRx; rx++) {
    for (let rz = minRz; rz <= maxRz; rz++) {
      const filePath = path.join(regionDir, `r.${rx}.${rz}.mca`);
      if (!fs.existsSync(filePath)) continue;
      let fd: number | null = null;
      try {
        fd = fs.openSync(filePath, 'r');
        const header = Buffer.alloc(4096);
        const bytesRead = fs.readSync(fd, header, 0, 4096, 0);
        if (bytesRead < 4096) continue;

        for (let idx = 0; idx < 1024; idx++) {
          const entry = header.readUInt32BE(idx * 4);
          if ((entry >>> 8) === 0 || (entry & 0xff) === 0) continue;
          const cx = rx * 32 + (idx % 32);
          const cz = rz * 32 + Math.floor(idx / 32);
          if (cx >= minCx && cx <= maxCx && cz >= minCz && cz <= maxCz) {
            existing.add(`${cx},${cz}`);
          }
        }
      } catch {
        // ignore locked/partial region file
      } finally {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  return existing;
}

export interface ParsedChunkyLine {
  type: 'progress' | 'finished' | 'cancelled';
  processed?: number;
  percent?: number;
  etaSeconds?: number;
  cps?: number;
}

export function parseChunkyProgressLine(text: string): ParsedChunkyLine | null {
  if (!text.toLowerCase().includes('chunky')) return null;

  if (/Task finished/i.test(text)) {
    const proc = text.match(/Processed:\s*([\d,]+)\s*chunks/i);
    return {
      type: 'finished',
      processed: proc ? parseInt(proc[1].replace(/,/g, ''), 10) : undefined,
      percent: 100,
      etaSeconds: 0,
    };
  }

  if (/Task cancelled/i.test(text) || /Tasks cancelled/i.test(text)) {
    return { type: 'cancelled' };
  }

  if (/Task running/i.test(text)) {
    const procMatch = text.match(/Processed:\s*([\d,]+)\s*chunks\s*\(([\d.]+)%\)/i);
    const etaMatch = text.match(/ETA:\s*(\d+):(\d+):(\d+)/i);
    const rateMatch = text.match(/Rate:\s*([\d.]+)\s*cps/i);
    if (procMatch) {
      const processed = parseInt(procMatch[1].replace(/,/g, ''), 10);
      const percent = parseFloat(procMatch[2]);
      const etaSeconds = etaMatch
        ? parseInt(etaMatch[1], 10) * 3600 + parseInt(etaMatch[2], 10) * 60 + parseInt(etaMatch[3], 10)
        : undefined;
      const cps = rateMatch ? parseFloat(rateMatch[1]) : undefined;
      return { type: 'progress', processed, percent, etaSeconds, cps };
    }
  }

  return null;
}

function toDimensionId(dim: 'overworld' | 'nether' | 'end'): string {
  if (dim === 'nether') return 'minecraft:the_nether';
  if (dim === 'end') return 'minecraft:the_end';
  return 'minecraft:overworld';
}

interface ActivePreloadJob {
  status: ChunkPreloadStatus;
  cancelRequested: boolean;
  unsubscribeConsole: () => void;
  recentKicks: Map<string, number>;
}

export class ChunkPreloadService {
  private readonly jobs = new Map<string, ActivePreloadJob>();
  private readonly lastStatus = new Map<string, ChunkPreloadStatus>();
  private onStatusChangeCb?: (status: ChunkPreloadStatus) => void;

  constructor(
    private readonly processManager: ServerProcessManager,
    private readonly mapService: MapService,
    private readonly addonService: AddonService
  ) {}

  setStatusListener(cb: (status: ChunkPreloadStatus) => void): void {
    this.onStatusChangeCb = cb;
  }

  getStatus(serverId: string): ChunkPreloadStatus | null {
    return this.jobs.get(serverId)?.status ?? this.lastStatus.get(serverId) ?? null;
  }

  isPreloading(serverId: string): boolean {
    return Boolean(this.jobs.get(serverId)?.status.running);
  }

  isChunkyInstalled(profile: ServerProfile): boolean {
    if (profile.engine === 'vanilla') return false;
    const addons = this.addonService.listAddons(profile);
    return addons.some((a) => a.enabled && a.name.toLowerCase().includes('chunky'));
  }

  async installChunky(profile: ServerProfile): Promise<{ installed: boolean; message: string }> {
    if (profile.engine === 'vanilla') {
      throw new Error('Chunky requires Fabric, Paper, or Forge. Vanilla servers use the built-in all-core pre-loader.');
    }
    await this.addonService.installFromModrinth(profile, 'chunky');
    const isRunning = this.processManager.getStatus(profile.id) === 'online';
    return {
      installed: true,
      message: isRunning
        ? 'Chunky installed! Restart the server once to unlock full async Chunky Turbo mode.'
        : 'Chunky installed! Start the server to use full async Chunky Turbo mode.',
    };
  }

  async estimate(profile: ServerProfile, options: ChunkPreloadOptions): Promise<ChunkPreloadEstimate> {
    const totalCores = Math.max(1, os.cpus().length);
    const spawn = await readWorldSpawn3D(profile.directory);
    const centerX = options.centerX ?? spawn.x;
    const centerZ = options.centerZ ?? spawn.z;
    const radiusBlocks = Math.max(64, Math.min(15_000, Math.round(options.radiusBlocks || 1000)));
    const radiusChunks = Math.ceil(radiusBlocks / 16);
    const centerCx = Math.floor(centerX / 16);
    const centerCz = Math.floor(centerZ / 16);
    const sideChunks = radiusChunks * 2 + 1;
    const totalChunks = sideChunks * sideChunks;

    const regionDir = this.mapService.resolveRegionDir(profile.directory, options.dimension);
    const existingSet = scanExistingChunksInBox(
      regionDir,
      centerCx - radiusChunks,
      centerCx + radiusChunks,
      centerCz - radiusChunks,
      centerCz + radiusChunks
    );
    const alreadyGenerated = Math.min(totalChunks, existingSet.size);
    const remainingChunks = Math.max(0, totalChunks - alreadyGenerated);

    const chunkyInstalled = this.isChunkyInstalled(profile);
    const chunkySupported = profile.engine !== 'vanilla';
    const engineMode: 'chunky' | 'native' = chunkyInstalled ? 'chunky' : 'native';

    // Conservative multi-core laptop throughput model (automatically replaced with live measured CPS while running)
    const estimatedCps =
      engineMode === 'chunky'
        ? Math.max(14, totalCores * 6.5)
        : Math.max(8, totalCores * 3.5);
    const estimatedSeconds = remainingChunks > 0 ? Math.max(1, Math.ceil(remainingChunks / estimatedCps)) : 0;

    const kbPerChunk = options.dimension === 'overworld' ? 14 : options.dimension === 'nether' ? 9 : 6;
    const estimatedDiskMb = Math.round(((remainingChunks * kbPerChunk) / 1024) * 10) / 10;

    return {
      dimension: options.dimension,
      radiusBlocks,
      centerX,
      centerZ,
      totalChunks,
      alreadyGenerated,
      remainingChunks,
      estimatedDiskMb,
      estimatedSeconds,
      totalCores,
      chunkyInstalled,
      chunkySupported,
      engineMode,
    };
  }

  private emitStatus(status: ChunkPreloadStatus): void {
    const snapshot = { ...status };
    this.lastStatus.set(status.serverId, snapshot);
    this.onStatusChangeCb?.(snapshot);
  }

  private buildKickReason(status: ChunkPreloadStatus): string {
    const pct = Math.round(status.percent);
    const eta = formatEtaShort(status.etaSeconds);
    return `Server is pre-loading world chunks (${pct}% done, ~${eta} left). Please rejoin once complete!`;
  }

  private kickPlayerNow(job: ActivePreloadJob, playerName: string): void {
    const now = Date.now();
    const key = playerName.toLowerCase();
    const lastKick = job.recentKicks.get(key) ?? 0;
    if (now - lastKick < 2000) return;
    job.recentKicks.set(key, now);

    job.status.kickedCount += 1;
    const reason = this.buildKickReason(job.status);
    this.emitStatus(job.status);
    this.processManager.pushSystemLine(
      job.status.serverId,
      'WARN',
      `[Preload Guard] Kicked ${playerName} during chunk pre-loading (${Math.round(job.status.percent)}% done).`
    );
    void this.processManager.sendCommand(job.status.serverId, `kick ${playerName} ${reason}`, true).catch(() => {});
  }

  async start(profile: ServerProfile, options: ChunkPreloadOptions): Promise<ChunkPreloadStatus> {
    if (this.jobs.get(profile.id)?.status.running) {
      throw new Error('Chunk pre-loading is already running for this server.');
    }

    const currentStatus = this.processManager.getStatus(profile.id);
    if (currentStatus === 'paused') {
      await this.processManager.resumeServer(profile);
      // Wait up to 30s for resumed server to reach online
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline && this.processManager.getStatus(profile.id) !== 'online') {
        await new Promise((r) => setTimeout(r, 400));
      }
    }

    const inst = this.processManager.getInstance(profile.id);
    if (!inst || inst.status !== 'online') {
      throw new Error('Start the server and wait until it is Online before pre-loading chunks.');
    }

    const est = await this.estimate(profile, options);
    const status: ChunkPreloadStatus = {
      serverId: profile.id,
      running: true,
      paused: false,
      engineMode: est.engineMode,
      dimension: est.dimension,
      radiusBlocks: est.radiusBlocks,
      centerX: est.centerX,
      centerZ: est.centerZ,
      totalChunks: est.totalChunks,
      doneChunks: est.alreadyGenerated,
      skippedChunks: est.alreadyGenerated,
      percent: est.totalChunks > 0 ? Math.min(99, Math.round((est.alreadyGenerated / est.totalChunks) * 1000) / 10) : 0,
      chunksPerSecond: 0,
      etaSeconds: est.estimatedSeconds,
      coresUsed: est.totalCores,
      totalCores: est.totalCores,
      kickPlayers: options.kickPlayers,
      kickedCount: 0,
      startedAt: Date.now(),
      message:
        est.engineMode === 'chunky'
          ? `Running Chunky across all ${est.totalCores} CPU threads...`
          : `Running all-core parallel generator across ${est.totalCores} CPU threads...`,
      error: null,
    };

    const job: ActivePreloadJob = {
      status,
      cancelRequested: false,
      unsubscribeConsole: () => {},
      recentKicks: new Map(),
    };

    // Suspend Auto-Pause while preloading
    this.processManager.setPreloading(profile.id, true);

    // Attach console listener for join-kick guard AND Chunky live telemetry
    job.unsubscribeConsole = this.processManager.addConsoleListener((line: ConsoleLine) => {
      if (line.serverId !== profile.id || !job.status.running) return;

      if (job.status.kickPlayers) {
        const joinMatch =
          line.text.match(/:\s+([A-Za-z0-9_]{1,16}) joined the game/) ??
          line.text.match(/:\s+([A-Za-z0-9_]{1,16})\[\/[^\]]+\] logged in with entity id/);
        if (joinMatch) {
          this.kickPlayerNow(job, joinMatch[1]);
        }
      }

      if (job.status.engineMode === 'chunky') {
        const parsed = parseChunkyProgressLine(line.text);
        if (!parsed) return;
        if (parsed.type === 'progress') {
          if (parsed.processed !== undefined) job.status.doneChunks = parsed.processed;
          if (parsed.percent !== undefined) job.status.percent = parsed.percent;
          if (parsed.cps !== undefined) job.status.chunksPerSecond = parsed.cps;
          if (parsed.etaSeconds !== undefined) job.status.etaSeconds = parsed.etaSeconds;
          job.status.message = `Chunky (${job.status.coresUsed} threads): ${job.status.doneChunks.toLocaleString()} chunks • ${job.status.chunksPerSecond.toFixed(1)} ch/s`;
          this.emitStatus(job.status);
        } else if (parsed.type === 'finished') {
          job.status.doneChunks = job.status.totalChunks;
          job.status.percent = 100;
          job.status.etaSeconds = 0;
          job.status.message = `Pre-loading complete! (${job.status.totalChunks.toLocaleString()} chunks ready)`;
          this.finishJob(profile.id, job);
        } else if (parsed.type === 'cancelled') {
          job.status.message = 'Pre-loading cancelled.';
          this.finishJob(profile.id, job);
        }
      }
    });

    this.jobs.set(profile.id, job);
    this.emitStatus(job.status);

    // Kick anyone currently online when preload starts so chunk gen is undisturbed
    if (options.kickPlayers && inst.onlinePlayers.size > 0) {
      for (const playerName of Array.from(inst.onlinePlayers)) {
        this.kickPlayerNow(job, playerName);
      }
    }

    if (est.engineMode === 'chunky') {
      void this.runChunkyPreload(profile, job);
    } else {
      void this.runNativeParallelPreload(profile, job);
    }

    return { ...job.status };
  }

  private finishJob(serverId: string, job: ActivePreloadJob): void {
    if (!job.status.running) return;
    job.status.running = false;
    job.status.paused = false;
    job.unsubscribeConsole();
    this.jobs.delete(serverId);
    this.processManager.setPreloading(serverId, false);
    this.emitStatus(job.status);
  }

  private async runChunkyPreload(profile: ServerProfile, job: ActivePreloadJob): Promise<void> {
    const dimId = toDimensionId(job.status.dimension);
    try {
      await this.processManager.sendCommand(profile.id, 'chunky cancel', true).catch(() => {});
      await this.processManager.sendCommand(profile.id, 'chunky confirm', true).catch(() => {});
      await this.processManager.sendCommand(profile.id, `chunky world ${dimId}`, true);
      await this.processManager.sendCommand(profile.id, `chunky center ${job.status.centerX} ${job.status.centerZ}`, true);
      await this.processManager.sendCommand(profile.id, `chunky radius ${job.status.radiusBlocks}`, true);
      await this.processManager.sendCommand(profile.id, 'chunky quiet 1', true);
      const startRes = await this.processManager.sendCommand(profile.id, 'chunky start', false);
      if (startRes.toLowerCase().includes('unknown') || startRes.toLowerCase().includes('incorrect')) {
        // Chunky JAR was added after server booted — seamlessly fall back to built-in parallel preloader!
        job.status.engineMode = 'native';
        job.status.message = `Chunky not loaded yet (restart to activate). Running built-in ${job.status.totalCores}-thread pre-loader...`;
        this.emitStatus(job.status);
        await this.runNativeParallelPreload(profile, job);
      }
    } catch (err) {
      job.status.error = String(err);
      job.status.message = 'Pre-loading stopped due to an error.';
      this.finishJob(profile.id, job);
    }
  }

  private async runNativeParallelPreload(profile: ServerProfile, job: ActivePreloadJob): Promise<void> {
    const dimId = toDimensionId(job.status.dimension);
    const radiusChunks = Math.ceil(job.status.radiusBlocks / 16);
    const centerCx = Math.floor(job.status.centerX / 16);
    const centerCz = Math.floor(job.status.centerZ / 16);

    // Scale parallel tile size to all available logical CPU cores (e.g. 4 cores => 4x4=16 parallel chunks, 8 => 5x5=25, 16 => 7x7=49)
    const batchSide = Math.min(8, Math.max(3, Math.ceil(Math.sqrt(job.status.totalCores * 3))));
    const batches = buildSpiralBatches(centerCx, centerCz, radiusChunks, batchSide);

    const regionDir = this.mapService.resolveRegionDir(profile.directory, job.status.dimension);
    const existingSet = scanExistingChunksInBox(
      regionDir,
      centerCx - radiusChunks,
      centerCx + radiusChunks,
      centerCz - radiusChunks,
      centerCz + radiusChunks
    );

    let generatedThisRun = 0;
    let skippedCount = 0;
    let processedCount = 0;
    let batchesSinceSave = 0;
    const genStartedAt = Date.now();

    try {
      // Clear any stale forceloaded chunks first
      await this.processManager.sendCommand(profile.id, `execute in ${dimId} run forceload remove all`, true).catch(() => {});

      for (const batch of batches) {
        if (job.cancelRequested || this.processManager.getStatus(profile.id) !== 'online') break;

        while (job.status.paused && !job.cancelRequested) {
          await new Promise((r) => setTimeout(r, 350));
        }
        if (job.cancelRequested) break;

        // Check how many chunks in this tile already exist on disk
        let existingInBatch = 0;
        for (let cz = batch.cz1; cz <= batch.cz2; cz++) {
          for (let cx = batch.cx1; cx <= batch.cx2; cx++) {
            if (existingSet.has(`${cx},${cz}`)) existingInBatch++;
          }
        }

        if (existingInBatch >= batch.chunkCount) {
          skippedCount += batch.chunkCount;
          processedCount += batch.chunkCount;
          job.status.skippedChunks = skippedCount;
          job.status.doneChunks = processedCount;
          job.status.percent = Math.min(99.9, Math.round((processedCount / job.status.totalChunks) * 1000) / 10);
          continue;
        }

        const bx1 = batch.cx1 * 16;
        const bz1 = batch.cz1 * 16;
        const bx2 = batch.cx2 * 16;
        const bz2 = batch.cz2 * 16;

        // Queue ALL chunks in the rectangle simultaneously across Minecraft's multi-core Worker-Main pool!
        await this.processManager.sendCommand(
          profile.id,
          `execute in ${dimId} run forceload add ${bx1} ${bz1} ${bx2} ${bz2}`,
          true
        );

        // Wait until the corners & center report fully loaded (`if loaded` passes once FULL status is reached)
        const probePoints: Array<[number, number]> = [
          [bx1, bz1],
          [bx2, bz2],
          [bx1, bz2],
          [bx2, bz1],
          [Math.floor((bx1 + bx2) / 2), Math.floor((bz1 + bz2) / 2)],
        ];
        const batchDeadline = Date.now() + 25_000;
        while (Date.now() < batchDeadline && !job.cancelRequested) {
          let allLoaded = true;
          for (const [px, pz] of probePoints) {
            const res = await this.processManager
              .sendCommand(profile.id, `execute in ${dimId} if loaded ${px} 64 ${pz}`, true)
              .catch(() => '');
            if (!res.toLowerCase().includes('test passed')) {
              allLoaded = false;
              break;
            }
          }
          if (allLoaded) break;
          await new Promise((r) => setTimeout(r, 250));
        }

        // Release tickets immediately so RAM stays low on modest laptops
        await this.processManager
          .sendCommand(profile.id, `execute in ${dimId} run forceload remove ${bx1} ${bz1} ${bx2} ${bz2}`, true)
          .catch(() => {});

        const newlyGenerated = batch.chunkCount - existingInBatch;
        generatedThisRun += newlyGenerated;
        skippedCount += existingInBatch;
        processedCount += batch.chunkCount;
        batchesSinceSave++;

        if (batchesSinceSave >= 4) {
          batchesSinceSave = 0;
          await this.processManager.sendCommand(profile.id, 'save-all', true).catch(() => {});
        }

        const elapsedSec = Math.max(0.5, (Date.now() - genStartedAt) / 1000);
        const cps = Math.round((generatedThisRun / elapsedSec) * 10) / 10;
        const remaining = Math.max(0, job.status.totalChunks - processedCount);
        const etaSeconds = cps > 0 ? Math.ceil(remaining / cps) : null;

        job.status.doneChunks = processedCount;
        job.status.skippedChunks = skippedCount;
        job.status.percent = Math.min(99.9, Math.round((processedCount / job.status.totalChunks) * 1000) / 10);
        job.status.chunksPerSecond = cps;
        job.status.etaSeconds = etaSeconds;
        job.status.message = `Parallel ${batchSide}×${batchSide} (${job.status.coresUsed} threads): ${processedCount.toLocaleString()} / ${job.status.totalChunks.toLocaleString()} chunks • ${cps} ch/s`;
        this.emitStatus(job.status);
      }

      // Final cleanup & flush
      if (this.processManager.getStatus(profile.id) === 'online') {
        await this.processManager.sendCommand(profile.id, `execute in ${dimId} run forceload remove all`, true).catch(() => {});
        await this.processManager.sendCommand(profile.id, 'save-all', true).catch(() => {});
      }

      if (job.cancelRequested) {
        job.status.message = `Pre-loading cancelled at ${Math.round(job.status.percent)}% (${processedCount.toLocaleString()} chunks saved).`;
      } else {
        job.status.doneChunks = job.status.totalChunks;
        job.status.percent = 100;
        job.status.etaSeconds = 0;
        job.status.message = `Pre-loading complete! ${job.status.totalChunks.toLocaleString()} chunks ready on disk.`;
      }
    } catch (err) {
      job.status.error = String(err);
      job.status.message = 'Pre-loading interrupted by error.';
    } finally {
      this.finishJob(profile.id, job);
    }
  }

  async pause(serverId: string): Promise<ChunkPreloadStatus | null> {
    const job = this.jobs.get(serverId);
    if (!job || !job.status.running) return null;
    job.status.paused = true;
    job.status.message = 'Pre-loading paused.';
    if (job.status.engineMode === 'chunky') {
      await this.processManager.sendCommand(serverId, 'chunky pause', true).catch(() => {});
    }
    this.emitStatus(job.status);
    return { ...job.status };
  }

  async resume(serverId: string): Promise<ChunkPreloadStatus | null> {
    const job = this.jobs.get(serverId);
    if (!job || !job.status.running) return null;
    job.status.paused = false;
    job.status.message = `Resuming across all ${job.status.coresUsed} CPU threads...`;
    if (job.status.engineMode === 'chunky') {
      await this.processManager.sendCommand(serverId, 'chunky continue', true).catch(() => {});
    }
    this.emitStatus(job.status);
    return { ...job.status };
  }

  async cancel(serverId: string): Promise<ChunkPreloadStatus | null> {
    const job = this.jobs.get(serverId);
    if (!job) return null;
    job.cancelRequested = true;
    job.status.paused = false;

    if (job.status.engineMode === 'chunky') {
      await this.processManager.sendCommand(serverId, 'chunky cancel', true).catch(() => {});
      await this.processManager.sendCommand(serverId, 'chunky confirm', true).catch(() => {});
      job.status.message = 'Pre-loading cancelled.';
      this.finishJob(serverId, job);
    } else {
      job.status.message = 'Stopping pre-loader and flushing chunks...';
      this.emitStatus(job.status);
    }
    return this.getStatus(serverId);
  }

  async cancelAll(): Promise<void> {
    const ids = Array.from(this.jobs.keys());
    await Promise.all(ids.map((id) => this.cancel(id)));
  }
}
