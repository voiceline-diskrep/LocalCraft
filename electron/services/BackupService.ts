import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type { BackupEntry, ServerProfile } from '../../src/types/server';
import type { ServerProcessManager } from './ServerProcessManager';

export class BackupService {
  constructor(
    private readonly backupsRoot: string,
    private readonly processManager: ServerProcessManager
  ) {
    fs.mkdirSync(this.backupsRoot, { recursive: true });
  }

  private getServerBackupDir(serverId: string): string {
    const dir = path.join(this.backupsRoot, serverId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  listBackups(serverId: string): BackupEntry[] {
    const dir = this.getServerBackupDir(serverId);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.zip'));
    return files
      .map((fileName) => {
        const filePath = path.join(dir, fileName);
        const stat = fs.statSync(filePath);
        return {
          id: fileName,
          fileName,
          filePath,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createBackup(profile: ServerProfile, keepLast?: number): Promise<BackupEntry> {
    const inst = this.processManager.getInstance(profile.id);
    if (inst && inst.status === 'online') {
      try {
        await this.processManager.sendCommand(profile.id, 'save-off');
        await this.processManager.sendCommand(profile.id, 'save-all');
        await new Promise((r) => setTimeout(r, 1500));
      } catch {
        // continue
      }
    }

    const zip = new AdmZip();
    const targets = [
      'world',
      'world_nether',
      'world_the_end',
      'server.properties',
      'whitelist.json',
      'ops.json',
      'banned-players.json',
      'banned-ips.json',
    ];

    for (const item of targets) {
      const full = path.join(profile.directory, item);
      if (!fs.existsSync(full)) continue;
      if (fs.statSync(full).isDirectory()) {
        zip.addLocalFolder(full, item);
      } else {
        zip.addLocalFile(full);
      }
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const fileName = `${profile.name.replace(/[^a-zA-Z0-9_-]/g, '_')}-${stamp}.zip`;
    const dest = path.join(this.getServerBackupDir(profile.id), fileName);
    zip.writeZip(dest);

    if (inst && inst.status === 'online') {
      try {
        await this.processManager.sendCommand(profile.id, 'save-on');
      } catch {
        // ignore
      }
    }

    if (keepLast && keepLast > 0) {
      const all = this.listBackups(profile.id);
      for (const old of all.slice(keepLast)) {
        if (fs.existsSync(old.filePath)) fs.unlinkSync(old.filePath);
      }
    }

    const stat = fs.statSync(dest);
    return {
      id: fileName,
      fileName,
      filePath: dest,
      sizeBytes: stat.size,
      createdAt: stat.mtime.toISOString(),
    };
  }

  restoreBackup(profile: ServerProfile, backupId: string): void {
    const inst = this.processManager.getInstance(profile.id);
    if (inst) {
      throw new Error('Stop the server before restoring a backup.');
    }
    const zipPath = path.join(this.getServerBackupDir(profile.id), backupId);
    if (!fs.existsSync(zipPath)) {
      throw new Error('Backup file not found.');
    }
    const zip = new AdmZip(zipPath);
    zip.extractAllTo(profile.directory, true);
  }

  deleteBackup(serverId: string, backupId: string): void {
    const zipPath = path.join(this.getServerBackupDir(serverId), backupId);
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  }
}
