import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ServerProfile, ServerTelemetry, SystemTelemetry } from '../../src/types/server';
import type { ServerProcessManager } from './ServerProcessManager';
import { PropertiesService } from './PropertiesService';

const execFileAsync = promisify(execFile);

function getDirSizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += getDirSizeBytes(full);
      } else if (entry.isFile()) {
        total += fs.statSync(full).size;
      }
    }
  } catch {
    // ignore transient file locks
  }
  return total;
}

export class TelemetryService {
  private readonly propsService = new PropertiesService();
  private readonly storageCache = new Map<string, { bytes: number; at: number }>();

  constructor(private readonly processManager: ServerProcessManager) {}

  getSystemTelemetry(): SystemTelemetry {
    const totalRamMb = Math.round(os.totalmem() / 1024 / 1024);
    const freeRamMb = Math.round(os.freemem() / 1024 / 1024);
    return {
      totalRamMb,
      freeRamMb,
      usedRamMb: totalRamMb - freeRamMb,
      cpuCount: os.cpus().length,
    };
  }

  private async sampleProcessMetrics(pids: number[]): Promise<Map<number, { ramMb: number; cpuPercent: number }>> {
    const result = new Map<number, { ramMb: number; cpuPercent: number }>();
    if (pids.length === 0) return result;

    try {
      const pidList = pids.join(',');
      const psScript = `Get-Process -Id ${pidList} -ErrorAction SilentlyContinue | Select-Object Id, WorkingSet64, CPU | ConvertTo-Json -Compress`;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], {
        timeout: 3000,
      });
      if (!stdout.trim()) return result;
      const parsed = JSON.parse(stdout);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of list) {
        if (item?.Id) {
          result.set(Number(item.Id), {
            ramMb: Math.round((Number(item.WorkingSet64) || 0) / 1024 / 1024),
            cpuPercent: Math.min(100, Math.round(((Number(item.CPU) || 0) % 100) * 10) / 10),
          });
        }
      }
    } catch {
      // ignore polling error
    }
    return result;
  }

  async collectAll(servers: ServerProfile[]): Promise<{
    servers: Record<string, ServerTelemetry>;
    system: SystemTelemetry;
  }> {
    const runningInstances = this.processManager.getAllInstances();
    const pids = runningInstances
      .map((i) => i.process.pid)
      .filter((pid): pid is number => typeof pid === 'number');

    const metrics = await this.sampleProcessMetrics(pids);
    const out: Record<string, ServerTelemetry> = {};

    for (const srv of servers) {
      const inst = this.processManager.getInstance(srv.id);
      const props = this.propsService.read(srv.directory);
      const maxPlayers = parseInt(props['max-players'] || '20', 10) || 20;

      // Refresh storage size every 30s to stay lightweight
      const cached = this.storageCache.get(srv.id);
      let storageBytes = cached?.bytes ?? 0;
      if (!cached || Date.now() - cached.at > 30_000) {
        storageBytes = getDirSizeBytes(srv.directory);
        this.storageCache.set(srv.id, { bytes: storageBytes, at: Date.now() });
      }

      if (inst && inst.process.pid) {
        const m = metrics.get(inst.process.pid);
        // Optional TPS query via RCON on Paper/modern MC
        if (inst.status === 'online' && inst.rcon && srv.engine === 'paper') {
          try {
            const tpsRes = await inst.rcon.send('tps');
            const tpsMatch = tpsRes.match(/(\d+(?:\.\d+)?)/);
            if (tpsMatch) inst.tps = Math.min(20, parseFloat(tpsMatch[1]));
          } catch {
            // ignore
          }
        }

        const idleSeconds =
          inst.status === 'online' && inst.emptySince !== null && !inst.isPreloading && inst.onlinePlayers.size === 0
            ? Math.max(0, Math.floor((Date.now() - inst.emptySince) / 1000))
            : null;
        const pauseDelay = Math.max(15, srv.autoPauseSeconds ?? 60);
        const autoPauseInSeconds =
          srv.autoPauseEnabled !== false && idleSeconds !== null ? Math.max(0, pauseDelay - idleSeconds) : null;

        out[srv.id] = {
          serverId: srv.id,
          status: inst.status,
          pid: inst.process.pid,
          cpuPercent: m?.cpuPercent ?? 0,
          ramUsedMb: m?.ramMb ?? 0,
          ramMaxMb: srv.ramMaxMb,
          uptimeSeconds: Math.floor((Date.now() - inst.startedAt) / 1000),
          storageBytes,
          tps: inst.tps,
          mspt: inst.mspt,
          onlinePlayers: Array.from(inst.onlinePlayers),
          maxPlayers,
          idleSeconds,
          autoPauseInSeconds,
          pausedReason: inst.pausedReason,
          preloading: inst.isPreloading,
        };
      } else {
        const pausedState = this.processManager.getPausedState(srv.id);
        out[srv.id] = {
          serverId: srv.id,
          status: pausedState ? 'paused' : 'offline',
          pid: null,
          cpuPercent: 0,
          ramUsedMb: 0,
          ramMaxMb: srv.ramMaxMb,
          uptimeSeconds: 0,
          storageBytes,
          tps: null,
          mspt: null,
          onlinePlayers: [],
          maxPlayers,
          idleSeconds: null,
          autoPauseInSeconds: null,
          pausedReason: pausedState?.reason ?? null,
          preloading: false,
        };
      }
    }

    return {
      servers: out,
      system: this.getSystemTelemetry(),
    };
  }
}
