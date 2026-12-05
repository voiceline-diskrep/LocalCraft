import fs from 'node:fs';
import path from 'node:path';
import type { DimensionLockRule, DimensionLocksConfig, ServerProfile } from '../../src/types/server';
import type { ConfigStore } from './ConfigStore';
import type { ServerProcessManager } from './ServerProcessManager';
import { readWorldSpawn3D } from './ChunkPreloadService';

export function isDimensionLockActive(rule: DimensionLockRule | undefined, nowMs = Date.now()): boolean {
  if (!rule || !rule.locked) return false;
  if (!rule.unlockAt) return true;
  const target = new Date(rule.unlockAt).getTime();
  if (Number.isNaN(target)) return true;
  return nowMs < target;
}

export function isDimensionLockExpired(rule: DimensionLockRule | undefined, nowMs = Date.now()): boolean {
  if (!rule || !rule.locked || !rule.unlockAt) return false;
  const target = new Date(rule.unlockAt).getTime();
  if (Number.isNaN(target)) return false;
  return nowMs >= target;
}

export function formatLockCountdown(unlockAt: string | null, nowMs = Date.now()): string {
  if (!unlockAt) return 'Manual unlock';
  const target = new Date(unlockAt).getTime();
  if (Number.isNaN(target)) return 'Manual unlock';
  const diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  if (diffSec === 0) return 'Unlocking now';
  const d = Math.floor(diffSec / 86400);
  const h = Math.floor((diffSec % 86400) / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function readOpNames(serverDir: string): Set<string> {
  const opsPath = path.join(serverDir, 'ops.json');
  if (!fs.existsSync(opsPath)) return new Set();
  try {
    const arr = JSON.parse(fs.readFileSync(opsPath, 'utf-8'));
    if (!Array.isArray(arr)) return new Set();
    return new Set(
      arr
        .map((e: { name?: string }) => (typeof e?.name === 'string' ? e.name.toLowerCase() : ''))
        .filter(Boolean)
    );
  } catch {
    return new Set();
  }
}

export class DimensionLockService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private readonly spawnCache = new Map<string, { pos: { x: number; y: number; z: number }; at: number }>();
  private onConfigChangedCb?: () => void;

  constructor(
    private readonly configStore: ConfigStore,
    private readonly processManager: ServerProcessManager
  ) {}

  setConfigChangedListener(cb: () => void): void {
    this.onConfigChangedCb = cb;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.ticking) return;
      this.ticking = true;
      void this.tick().finally(() => {
        this.ticking = false;
      });
    }, 1500);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async getCachedSpawn(profile: ServerProfile): Promise<{ x: number; y: number; z: number }> {
    const cached = this.spawnCache.get(profile.id);
    if (cached && Date.now() - cached.at < 60_000) {
      return cached.pos;
    }
    const pos = await readWorldSpawn3D(profile.directory);
    this.spawnCache.set(profile.id, { pos, at: Date.now() });
    return pos;
  }

  private async announceUnlock(serverId: string, dimLabel: 'The Nether' | 'The End'): Promise<void> {
    const color = dimLabel === 'The Nether' ? 'gold' : 'light_purple';
    const titleJson = JSON.stringify({ text: `${dimLabel.toUpperCase()} UNLOCKED!`, color, bold: true });
    const subJson = JSON.stringify({ text: 'Portals are now open — good luck!', color: 'yellow' });
    const chatJson = JSON.stringify({
      text: '[LocalCraft] ',
      color: 'gold',
      extra: [{ text: `${dimLabel} is now UNLOCKED!`, color: 'green', bold: true }],
    });

    this.processManager.pushSystemLine(serverId, 'INFO', `[Dimension Lock] ${dimLabel} timer finished — now UNLOCKED!`);
    await this.processManager.sendCommand(serverId, `title @a title ${titleJson}`, true).catch(() => {});
    await this.processManager.sendCommand(serverId, `title @a subtitle ${subJson}`, true).catch(() => {});
    await this.processManager.sendCommand(serverId, `tellraw @a ${chatJson}`, true).catch(() => {});
    await this.processManager
      .sendCommand(serverId, 'execute as @a at @s run playsound minecraft:ui.toast.challenge_complete master @s ~ ~ ~ 1 1', true)
      .catch(() => {});
  }

  private async enforceDimension(
    profile: ServerProfile,
    dimId: 'minecraft:the_nether' | 'minecraft:the_end',
    dimLabel: 'The Nether' | 'The End',
    rule: DimensionLockRule,
    bypassOps: boolean,
    onlinePlayers: Set<string>
  ): Promise<void> {
    // Ultra-lightweight silent check: only run bounce commands if a player is actually inside the locked dimension!
    const probe = await this.processManager
      .sendCommand(profile.id, `execute in ${dimId} if entity @a[distance=0..]`, true)
      .catch(() => '');

    if (!probe.toLowerCase().includes('test passed')) {
      return;
    }

    const selectors: string[] = [];
    if (!bypassOps) {
      selectors.push('@a[distance=0..]');
    } else {
      const ops = readOpNames(profile.directory);
      for (const name of onlinePlayers) {
        if (!ops.has(name.toLowerCase())) {
          selectors.push(`@a[name=${name},distance=0..]`);
        }
      }
      if (selectors.length === 0) return;
    }

    const spawn = await this.getCachedSpawn(profile);
    const countdown = formatLockCountdown(rule.unlockAt);
    const untilText = rule.unlockAt
      ? `${dimLabel} is locked until ${new Date(rule.unlockAt).toLocaleString()} (${countdown} left)!`
      : `${dimLabel} is currently locked by the server host.`;

    const chatJson = JSON.stringify({
      text: '[LocalCraft] ',
      color: 'red',
      bold: true,
      extra: [{ text: untilText, color: 'yellow', bold: false }],
    });
    const actionBarJson = JSON.stringify({
      text: rule.unlockAt ? `${dimLabel} is locked! Unlocks in ${countdown}` : `${dimLabel} is currently locked!`,
      color: 'red',
      bold: true,
    });

    for (const sel of selectors) {
      // Check individual selector if filtering non-ops so we don't fire unnecessary commands
      if (bypassOps) {
        const pRes = await this.processManager
          .sendCommand(profile.id, `execute in ${dimId} if entity ${sel}`, true)
          .catch(() => '');
        if (!pRes.toLowerCase().includes('test passed')) continue;
      }

      await this.processManager
        .sendCommand(profile.id, `execute in ${dimId} as ${sel} run tellraw @s ${chatJson}`, true)
        .catch(() => {});
      await this.processManager
        .sendCommand(profile.id, `execute in ${dimId} as ${sel} run title @s actionbar ${actionBarJson}`, true)
        .catch(() => {});
      await this.processManager
        .sendCommand(
          profile.id,
          `execute in ${dimId} as ${sel} at @s run playsound minecraft:entity.villager.no master @s ~ ~ ~ 1 0.8`,
          true
        )
        .catch(() => {});
      await this.processManager
        .sendCommand(
          profile.id,
          `execute in ${dimId} as ${sel} in minecraft:overworld run tp @s ${spawn.x} ${spawn.y} ${spawn.z}`,
          true
        )
        .catch(() => {});
    }

    this.processManager.pushSystemLine(
      profile.id,
      'WARN',
      `[Dimension Lock] Returned player(s) from locked ${dimLabel} back to Overworld spawn (${spawn.x}, ${spawn.y}, ${spawn.z}).`
    );
  }

  private async tick(): Promise<void> {
    const now = Date.now();
    const servers = this.configStore.getServers();

    for (const srv of servers) {
      const locks: DimensionLocksConfig | undefined = srv.dimensionLocks;
      if (!locks) continue;

      let configChanged = false;
      const nextLocks: DimensionLocksConfig = {
        nether: { ...locks.nether },
        end: { ...locks.end },
        bypassOps: locks.bypassOps,
      };

      const inst = this.processManager.getInstance(srv.id);
      const isOnline = inst !== undefined && inst.status === 'online';

      // 1. Check scheduled auto-unlocks (even if server is offline, clear expired locks)
      if (isDimensionLockExpired(locks.nether, now)) {
        nextLocks.nether = { locked: false, unlockAt: null };
        configChanged = true;
        if (isOnline) {
          void this.announceUnlock(srv.id, 'The Nether');
        }
      }
      if (isDimensionLockExpired(locks.end, now)) {
        nextLocks.end = { locked: false, unlockAt: null };
        configChanged = true;
        if (isOnline) {
          void this.announceUnlock(srv.id, 'The End');
        }
      }

      if (configChanged) {
        this.configStore.updateServer(srv.id, { dimensionLocks: nextLocks });
        this.onConfigChangedCb?.();
      }

      // 2. Enforce active locks for online players
      if (!isOnline || !inst || inst.onlinePlayers.size === 0) continue;

      if (isDimensionLockActive(nextLocks.nether, now)) {
        await this.enforceDimension(
          srv,
          'minecraft:the_nether',
          'The Nether',
          nextLocks.nether,
          nextLocks.bypassOps,
          inst.onlinePlayers
        );
      }

      if (isDimensionLockActive(nextLocks.end, now)) {
        await this.enforceDimension(
          srv,
          'minecraft:the_end',
          'The End',
          nextLocks.end,
          nextLocks.bypassOps,
          inst.onlinePlayers
        );
      }
    }
  }
}
