import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { Rcon } from 'rcon-client';
import type { AutoPauseMode, ConsoleLine, ServerProfile, ServerStatus } from '../../src/types/server';
import { PropertiesService } from './PropertiesService';
import { SleepProxyService } from './SleepProxyService';

const AIKARS_FLAGS = [
  '-XX:+UseG1GC',
  '-XX:+ParallelRefProcEnabled',
  '-XX:MaxGCPauseMillis=200',
  '-XX:+UnlockExperimentalVMOptions',
  '-XX:+DisableExplicitGC',
  '-XX:+AlwaysPreTouch',
  '-XX:G1NewSizePercent=30',
  '-XX:G1MaxNewSizePercent=40',
  '-XX:G1HeapRegionSize=8M',
  '-XX:G1ReservePercent=20',
  '-XX:G1HeapWastePercent=5',
  '-XX:G1MixedGCCountTarget=4',
  '-XX:InitiatingHeapOccupancyPercent=15',
  '-XX:G1MixedGCLiveThresholdPercent=90',
  '-XX:G1RSetUpdatingPauseTimePercent=5',
  '-XX:SurvivorRatio=32',
  '-XX:+PerfDisableSharedMem',
  '-XX:MaxTenuringThreshold=1',
];

export interface RunningServerInstance {
  profile: ServerProfile;
  process: ChildProcessWithoutNullStreams;
  status: ServerStatus;
  startedAt: number;
  rcon: Rcon | null;
  rconConnecting?: Promise<Rcon | null> | null;
  onlinePlayers: Set<string>;
  tps: number | null;
  mspt: number | null;
  manualStop: boolean;
  emptySince: number | null;
  isPreloading: boolean;
  tickFrozen: boolean;
  pausedReason: string | null;
  pausingInFlight: boolean;
}

export interface PausedServerState {
  profile: ServerProfile;
  pausedAt: number;
  reason: string;
  mode: AutoPauseMode;
}

export class ServerProcessManager {
  private readonly instances = new Map<string, RunningServerInstance>();
  private readonly pausedServers = new Map<string, PausedServerState>();
  private readonly consoleHistory = new Map<string, ConsoleLine[]>();
  private readonly propsService = new PropertiesService();
  private readonly sleepProxy = new SleepProxyService();
  private readonly consoleListeners = new Set<(line: ConsoleLine) => void>();
  private profileResolver?: (serverId: string) => ServerProfile | undefined;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.startIdleMonitor();
  }

  setProfileResolver(resolver: (serverId: string) => ServerProfile | undefined): void {
    this.profileResolver = resolver;
  }

  setConsoleListener(cb: (line: ConsoleLine) => void): void {
    this.consoleListeners.add(cb);
  }

  addConsoleListener(cb: (line: ConsoleLine) => void): () => void {
    this.consoleListeners.add(cb);
    return () => {
      this.consoleListeners.delete(cb);
    };
  }

  getInstance(serverId: string): RunningServerInstance | undefined {
    return this.instances.get(serverId);
  }

  getPausedState(serverId: string): PausedServerState | undefined {
    return this.pausedServers.get(serverId);
  }

  getAllInstances(): RunningServerInstance[] {
    return Array.from(this.instances.values());
  }

  getStatus(serverId: string): ServerStatus {
    const inst = this.instances.get(serverId);
    if (inst) return inst.status;
    if (this.pausedServers.has(serverId)) return 'paused';
    return 'offline';
  }

  getConsoleHistory(serverId: string): ConsoleLine[] {
    return this.consoleHistory.get(serverId) ?? [];
  }

  setPreloading(serverId: string, active: boolean): void {
    const inst = this.instances.get(serverId);
    if (!inst) return;
    inst.isPreloading = active;
    if (active) {
      inst.emptySince = null;
      if (inst.tickFrozen) {
        inst.tickFrozen = false;
        inst.status = 'online';
        inst.pausedReason = null;
        void this.sendCommand(serverId, 'tick unfreeze').catch(() => {});
      }
    } else if (inst.onlinePlayers.size === 0 && inst.status === 'online') {
      inst.emptySince = Date.now();
    }
  }

  syncProfile(profile: ServerProfile): void {
    const inst = this.instances.get(profile.id);
    if (inst) {
      inst.profile = profile;
      if (profile.autoPauseEnabled === false) {
        inst.emptySince = null;
      } else if (inst.status === 'online' && inst.onlinePlayers.size === 0 && !inst.isPreloading && inst.emptySince === null) {
        inst.emptySince = Date.now();
      }
    }
    const paused = this.pausedServers.get(profile.id);
    if (paused) {
      paused.profile = profile;
    }
  }

  private resolveLatestProfile(fallback: ServerProfile): ServerProfile {
    return this.profileResolver?.(fallback.id) ?? fallback;
  }

  private startIdleMonitor(): void {
    if (this.idleTimer) return;
    this.idleTimer = setInterval(() => {
      const now = Date.now();
      for (const inst of this.instances.values()) {
        if (inst.status !== 'online' || inst.manualStop || inst.pausingInFlight) continue;
        const profile = this.resolveLatestProfile(inst.profile);
        inst.profile = profile;

        if (profile.autoPauseEnabled === false) {
          inst.emptySince = null;
          continue;
        }

        // Never auto-pause while pre-loading chunks or while any player is connected
        if (inst.isPreloading || inst.onlinePlayers.size > 0) {
          inst.emptySince = null;
          continue;
        }

        if (inst.emptySince === null) {
          inst.emptySince = now;
          continue;
        }

        const delaySec = Math.max(15, profile.autoPauseSeconds ?? 60);
        const elapsedSec = (now - inst.emptySince) / 1000;
        if (elapsedSec >= delaySec) {
          void this.pauseServer(
            profile,
            `Auto-paused after ${delaySec}s with no players`
          ).catch(() => {});
        }
      }
    }, 1000);
  }

  public pushSystemLine(serverId: string, level: ConsoleLine['level'], text: string): void {
    this.pushConsoleLine(serverId, level, text);
  }

  private pushConsoleLine(serverId: string, level: ConsoleLine['level'], text: string): void {
    const line: ConsoleLine = {
      serverId,
      timestamp: new Date().toLocaleTimeString('en-GB', { hour12: false }),
      level,
      text,
    };
    const buf = this.consoleHistory.get(serverId) ?? [];
    buf.push(line);
    if (buf.length > 500) buf.shift();
    this.consoleHistory.set(serverId, buf);
    for (const cb of this.consoleListeners) {
      try {
        cb(line);
      } catch {
        // isolate listener errors
      }
    }
  }

  private buildLaunchArgs(profile: ServerProfile): string[] {
    const cores = Math.max(2, os.cpus().length);
    const concThreads = Math.max(1, Math.floor(cores / 2));
    const memArgs = [`-Xms${profile.ramMinMb}M`, `-Xmx${profile.ramMaxMb}M`];
    // Unlock all logical CPU cores for Minecraft's background chunk workers & parallel GC
    const multiCoreArgs = [
      `-Dmax.bg.threads=${cores}`,
      `-XX:ParallelGCThreads=${cores}`,
      `-XX:ConcGCThreads=${concThreads}`,
    ];
    const gcArgs = profile.useAikarsFlags
      ? [...AIKARS_FLAGS, ...multiCoreArgs]
      : ['-XX:+UseG1GC', '-XX:+ParallelRefProcEnabled', ...multiCoreArgs];

    if (profile.engine === 'forge') {
      const forgeLibBase = path.join(profile.directory, 'libraries', 'net', 'minecraftforge', 'forge');
      if (fs.existsSync(forgeLibBase)) {
        for (const entry of fs.readdirSync(forgeLibBase)) {
          const winArgs = path.join(forgeLibBase, entry, 'win_args.txt');
          if (fs.existsSync(winArgs)) {
            return [...memArgs, ...gcArgs, `@${winArgs}`, 'nogui'];
          }
        }
      }
      const legacyJar = fs
        .readdirSync(profile.directory)
        .find((f) => f.startsWith('forge-') && f.endsWith('.jar') && !f.includes('installer'));
      if (legacyJar) {
        return [...memArgs, ...gcArgs, '-jar', legacyJar, 'nogui'];
      }
    }

    return [...memArgs, ...gcArgs, '-jar', 'server.jar', 'nogui'];
  }

  async startServer(profileInput: ServerProfile): Promise<void> {
    const profile = this.resolveLatestProfile(profileInput);

    // If the server is currently hibernating, close the Wake-on-Join proxy first so the port is free
    if (this.pausedServers.has(profile.id)) {
      this.pausedServers.delete(profile.id);
      await this.sleepProxy.stop(profile.id);
    }

    const existing = this.instances.get(profile.id);
    if (existing) {
      if (existing.tickFrozen) {
        await this.resumeServer(profile);
        return;
      }
      throw new Error(`Server "${profile.name}" is already running.`);
    }

    // Port conflict guard across concurrent running or hibernating servers
    for (const other of this.instances.values()) {
      if (other.profile.port === profile.port) {
        throw new Error(
          `Port ${profile.port} is already in use by "${other.profile.name}". Change the port in Settings.`
        );
      }
      if (other.profile.rconPort === profile.rconPort) {
        throw new Error(
          `RCON port ${profile.rconPort} is already in use by "${other.profile.name}".`
        );
      }
    }
    for (const paused of this.pausedServers.values()) {
      if (paused.profile.id !== profile.id && paused.profile.port === profile.port) {
        throw new Error(
          `Port ${profile.port} is reserved by paused server "${paused.profile.name}". Stop it or change the port.`
        );
      }
    }

    // Configure pause-when-empty-seconds:
    // - In 'hibernate' mode, set to 0 so MC's internal pause never blocks chunk preloading while LocalCraft handles 60s full sleep.
    // - In 'tick_freeze' mode, mirror the configured idle timeout natively in MC 1.21.2+.
    const useNativeEmptyPause = profile.autoPauseEnabled !== false && profile.autoPauseMode === 'tick_freeze';
    const nativePauseSeconds = useNativeEmptyPause ? Math.max(15, profile.autoPauseSeconds ?? 60) : 0;

    this.propsService.save(profile.directory, {
      'server-port': String(profile.port),
      'online-mode': profile.crackedMode ? 'false' : 'true',
      'enable-rcon': 'true',
      'rcon.port': String(profile.rconPort),
      'rcon.password': profile.rconPassword,
      'pause-when-empty-seconds': String(nativePauseSeconds),
    });

    const cores = Math.max(2, os.cpus().length);
    const args = this.buildLaunchArgs(profile);
    this.pushConsoleLine(
      profile.id,
      'INFO',
      `Starting ${profile.name} (${profile.engine} ${profile.mcVersion}) on port ${profile.port} using all ${cores} CPU threads...`
    );

    const child = spawn(profile.javaPath, args, {
      cwd: profile.directory,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const instance: RunningServerInstance = {
      profile,
      process: child,
      status: 'starting',
      startedAt: Date.now(),
      rcon: null,
      onlinePlayers: new Set(),
      tps: null,
      mspt: null,
      manualStop: false,
      emptySince: null,
      isPreloading: false,
      tickFrozen: false,
      pausedReason: null,
      pausingInFlight: false,
    };
    this.instances.set(profile.id, instance);

    const handleChunk = (raw: Buffer, fallbackLevel: ConsoleLine['level']) => {
      const lines = raw.toString('utf-8').split(/\r?\n/).filter(Boolean);
      for (const text of lines) {
        let level = fallbackLevel;
        if (text.includes('/WARN]') || text.includes('[WARN]')) level = 'WARN';
        if (text.includes('/ERROR]') || text.includes('[ERROR]') || text.includes('Exception')) level = 'ERROR';
        this.pushConsoleLine(profile.id, level, text);

        // Detect server ready
        if (instance.status === 'starting' && /Done \([\d.]+s\)!/.test(text)) {
          instance.status = 'online';
          if (instance.onlinePlayers.size === 0 && !instance.isPreloading) {
            instance.emptySince = Date.now();
          }
          void this.connectRconWithRetry(instance);
        }

        // MC often binds RCON a split-second AFTER "Done (...)!" — connect immediately once bound
        if (text.includes('RCON running on') && !instance.rcon) {
          void this.connectRconWithRetry(instance);
        }

        // Track player joins & leaves
        const joinMatch = text.match(/:\s+([A-Za-z0-9_]{1,16}) joined the game/);
        if (joinMatch) {
          instance.onlinePlayers.add(joinMatch[1]);
          instance.emptySince = null;
          if (instance.tickFrozen) {
            instance.tickFrozen = false;
            instance.status = 'online';
            instance.pausedReason = null;
            void this.sendCommand(profile.id, 'tick unfreeze').catch(() => {});
          }
        }

        const leaveMatch = text.match(/:\s+([A-Za-z0-9_]{1,16}) left the game/);
        if (leaveMatch) {
          instance.onlinePlayers.delete(leaveMatch[1]);
          if (instance.onlinePlayers.size === 0 && instance.status === 'online' && !instance.isPreloading) {
            instance.emptySince = Date.now();
          }
        }
      }
    };

    child.stdout.on('data', (d: Buffer) => handleChunk(d, 'INFO'));
    child.stderr.on('data', (d: Buffer) => handleChunk(d, 'WARN'));

    child.on('exit', (code) => {
      if (instance.rcon) {
        instance.rcon.end().catch(() => {});
      }
      this.instances.delete(profile.id);
      const crashed = !instance.manualStop && code !== 0;
      const latest = this.resolveLatestProfile(instance.profile);

      if (!instance.pausingInFlight) {
        this.pushConsoleLine(
          profile.id,
          crashed ? 'ERROR' : 'INFO',
          crashed ? `Server crashed with exit code ${code}.` : `Server stopped (exit code ${code ?? 0}).`
        );
      }

      if (crashed && (latest.autoRestart || latest.alwaysOn)) {
        this.pushConsoleLine(profile.id, 'WARN', 'Auto-restart / Always-On enabled: restarting in 5 seconds...');
        setTimeout(() => {
          if (!this.instances.has(profile.id) && !this.pausedServers.has(profile.id)) {
            void this.startServer(latest).catch(() => {});
          }
        }, 5000);
      }
    });
  }

  /**
   * Pauses a running server to save laptop CPU & RAM:
   * - 'hibernate' (default): saves world, shuts down Java (0 MB RAM, 0% CPU), and opens the
   *   Wake-on-Join TCP proxy on the Minecraft port so any player joining wakes it automatically.
   * - 'tick_freeze': freezes server ticks via RCON (`tick freeze`) for instant wake-on-join.
   */
  async pauseServer(profileInput: ServerProfile, reason = 'Paused by LocalCraft'): Promise<void> {
    const profile = this.resolveLatestProfile(profileInput);
    const inst = this.instances.get(profile.id);
    if (!inst || inst.pausingInFlight || inst.manualStop) return;

    const mode: AutoPauseMode = profile.autoPauseMode ?? 'hibernate';

    if (mode === 'tick_freeze') {
      inst.tickFrozen = true;
      inst.status = 'paused';
      inst.pausedReason = `${reason} • World ticks frozen (instant join)`;
      this.pushConsoleLine(profile.id, 'INFO', `[LocalCraft] ${inst.pausedReason}`);
      await this.sendCommand(profile.id, 'save-all').catch(() => {});
      await this.sendCommand(profile.id, 'tick freeze').catch(() => {});
      return;
    }

    // Full Hibernate mode (0 MB RAM, 0% CPU + Wake-on-Join TCP Proxy)
    inst.pausingInFlight = true;
    this.pushConsoleLine(
      profile.id,
      'INFO',
      `[LocalCraft] ${reason}. Saving world and entering low-power sleep mode (Wake-on-Join active)...`
    );

    await this.stopServerProcessOnly(profile.id);

    const props = this.propsService.read(profile.directory);
    const maxPlayers = parseInt(props['max-players'] || '20', 10) || 20;

    try {
      await this.sleepProxy.start(profile, maxPlayers, (serverId, playerName) => {
        const latest = this.resolveLatestProfile(profile);
        this.pushConsoleLine(
          serverId,
          'INFO',
          `[LocalCraft] Wake-on-Join triggered by ${playerName}! Starting ${latest.name}...`
        );
        void this.resumeServer(latest).catch((err) => {
          this.pushConsoleLine(serverId, 'ERROR', `[LocalCraft] Failed to wake server: ${String(err)}`);
        });
      });

      this.pausedServers.set(profile.id, {
        profile,
        pausedAt: Date.now(),
        reason: `${reason} • Sleeping (0 MB RAM) — Join to wake`,
        mode: 'hibernate',
      });
      this.pushConsoleLine(
        profile.id,
        'INFO',
        `[LocalCraft] Server is now PAUSED (0 MB RAM, 0% CPU). Listening on port ${profile.port} for any player to wake it up.`
      );
    } catch (err) {
      this.pushConsoleLine(
        profile.id,
        'WARN',
        `[LocalCraft] Could not bind Wake-on-Join proxy on port ${profile.port}: ${String(err)}. Server stopped.`
      );
    }
  }

  async resumeServer(profileInput: ServerProfile): Promise<void> {
    const profile = this.resolveLatestProfile(profileInput);
    const inst = this.instances.get(profile.id);
    if (inst && inst.tickFrozen) {
      inst.tickFrozen = false;
      inst.status = 'online';
      inst.pausedReason = null;
      inst.emptySince = inst.onlinePlayers.size === 0 && !inst.isPreloading ? Date.now() : null;
      await this.sendCommand(profile.id, 'tick unfreeze').catch(() => {});
      this.pushConsoleLine(profile.id, 'INFO', '[LocalCraft] Server resumed (ticks unfrozen).');
      return;
    }

    if (this.pausedServers.has(profile.id)) {
      this.pausedServers.delete(profile.id);
      await this.sleepProxy.stop(profile.id);
      await this.startServer(profile);
      return;
    }

    if (!inst) {
      await this.startServer(profile);
    }
  }

  private async connectRconWithRetry(instance: RunningServerInstance, maxAttempts = 6): Promise<Rcon | null> {
    if (instance.rcon) return instance.rcon;
    if (instance.rconConnecting) return instance.rconConnecting;

    const task = (async () => {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (!this.instances.has(instance.profile.id) || instance.manualStop) return null;
        try {
          const rcon = await Rcon.connect({
            host: '127.0.0.1',
            port: instance.profile.rconPort,
            password: instance.profile.rconPassword,
            timeout: 4000,
          });
          instance.rcon = rcon;
          rcon.on('error', () => {
            if (instance.rcon === rcon) instance.rcon = null;
          });
          rcon.on('end', () => {
            if (instance.rcon === rcon) instance.rcon = null;
          });
          return rcon;
        } catch {
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 600));
          }
        }
      }
      return null;
    })();

    instance.rconConnecting = task;
    try {
      return await task;
    } finally {
      if (instance.rconConnecting === task) {
        instance.rconConnecting = null;
      }
    }
  }

  async ensureRcon(serverId: string): Promise<Rcon | null> {
    const inst = this.instances.get(serverId);
    if (!inst || (inst.status !== 'online' && inst.status !== 'paused')) return null;
    if (inst.rcon) return inst.rcon;
    return this.connectRconWithRetry(inst, 2);
  }

  async sendCommand(serverId: string, command: string, silent = false): Promise<string> {
    const inst = this.instances.get(serverId);
    if (!inst) throw new Error('Server is not running.');
    const clean = command.replace(/^\//, '').trim();
    if (!silent) {
      this.pushConsoleLine(serverId, 'CMD', `> ${clean}`);
    }

    const rcon = inst.rcon ?? (await this.ensureRcon(serverId));
    if (rcon) {
      try {
        const res = await rcon.send(clean);
        if (!silent && res?.trim()) {
          this.pushConsoleLine(serverId, 'INFO', res.trim());
        }
        return res ?? '';
      } catch {
        // Fallback to stdin
      }
    }

    inst.process.stdin.write(clean + '\n');
    return '';
  }

  private async stopServerProcessOnly(serverId: string): Promise<void> {
    const inst = this.instances.get(serverId);
    if (!inst) return;
    inst.manualStop = true;
    inst.status = 'stopping';

    try {
      await this.sendCommand(serverId, 'save-all', true);
      await this.sendCommand(serverId, 'stop', true);
    } catch {
      inst.process.kill();
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (this.instances.has(serverId)) {
          inst.process.kill('SIGKILL');
        }
        resolve();
      }, 15_000);
      inst.process.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async stopServer(serverId: string): Promise<void> {
    if (this.pausedServers.has(serverId)) {
      this.pausedServers.delete(serverId);
      await this.sleepProxy.stop(serverId);
      this.pushConsoleLine(serverId, 'INFO', '[LocalCraft] Stopped sleeping server (Wake-on-Join disabled).');
    }
    await this.stopServerProcessOnly(serverId);
  }

  killServer(serverId: string): void {
    if (this.pausedServers.has(serverId)) {
      this.pausedServers.delete(serverId);
      void this.sleepProxy.stop(serverId);
    }
    const inst = this.instances.get(serverId);
    if (!inst) return;
    inst.manualStop = true;
    inst.process.kill('SIGKILL');
  }

  async stopAll(): Promise<void> {
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
    await this.sleepProxy.stopAll();
    this.pausedServers.clear();
    const ids = Array.from(this.instances.keys());
    await Promise.all(ids.map((id) => this.stopServerProcessOnly(id)));
  }
}
