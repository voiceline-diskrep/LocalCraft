import type { ConfigStore } from './ConfigStore';
import type { BackupService } from './BackupService';
import type { ServerProcessManager } from './ServerProcessManager';
import type { NetworkService } from './NetworkService';

export class SchedulerService {
  private timer: NodeJS.Timeout | null = null;
  private duckDnsTick = 0;

  constructor(
    private readonly configStore: ConfigStore,
    private readonly backupService: BackupService,
    private readonly processManager: ServerProcessManager,
    private readonly networkService: NetworkService
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, 60_000);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    const cfg = this.configStore.getConfig();

    // Auto-update DuckDNS every 15 minutes if enabled
    this.duckDnsTick++;
    if (cfg.network.autoUpdateDuckDns && cfg.network.duckDnsDomain && cfg.network.duckDnsToken && this.duckDnsTick >= 15) {
      this.duckDnsTick = 0;
      void this.networkService.syncDuckDns();
    }

    const now = Date.now();
    for (const task of cfg.schedules) {
      if (!task.enabled) continue;
      const last = task.lastRunAt ? new Date(task.lastRunAt).getTime() : 0;
      if (now - last < task.intervalMinutes * 60_000) continue;

      const profile = this.configStore.getServer(task.serverId);
      if (!profile) continue;

      this.configStore.upsertSchedule({ ...task, lastRunAt: new Date(now).toISOString() });

      if (task.type === 'backup') {
        void this.backupService.createBackup(profile, task.keepLastBackups ?? 5).catch(() => {});
      } else if (task.type === 'restart') {
        const inst = this.processManager.getInstance(profile.id);
        if (inst && inst.status === 'online') {
          void (async () => {
            await this.processManager.sendCommand(profile.id, 'say [LocalCraft] Scheduled restart in 10 seconds!').catch(() => {});
            await new Promise((r) => setTimeout(r, 10_000));
            await this.processManager.stopServer(profile.id);
            await this.processManager.startServer(profile);
          })();
        }
      }
    }
  }
}
