import React, { useCallback, useEffect, useState } from 'react';
import { Archive, RotateCcw, Trash2, Clock, Plus } from 'lucide-react';
import type { BackupEntry, ScheduledTaskConfig, ServerProfile } from '../types/server';

interface Props {
  server: ServerProfile;
  schedules: ScheduledTaskConfig[];
  onRefreshConfig: () => Promise<void>;
}

export const Backups: React.FC<Props> = ({ server, schedules, onRefreshConfig }) => {
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [intervalMin, setIntervalMin] = useState(120);
  const [keepLast, setKeepLast] = useState(5);

  const load = useCallback(async () => {
    const list = await window.localcraft.listBackups(server.id);
    setBackups(list);
  }, [server.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    setCreating(true);
    setMsg(null);
    try {
      await window.localcraft.createBackup(server.id);
      await load();
      setMsg('Backup created successfully!');
    } catch (err) {
      setMsg(String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async (backupId: string) => {
    if (!confirm('Restore this backup? Current world files will be overwritten. (Server must be stopped)')) return;
    setMsg(null);
    try {
      await window.localcraft.restoreBackup(server.id, backupId);
      setMsg('Backup restored!');
    } catch (err) {
      setMsg(String(err));
    }
  };

  const serverSchedules = schedules.filter((s) => s.serverId === server.id);

  const addSchedule = async (type: 'backup' | 'restart') => {
    await window.localcraft.upsertSchedule({
      id: `${server.id}-${type}`,
      serverId: server.id,
      type,
      intervalMinutes: intervalMin,
      enabled: true,
      keepLastBackups: type === 'backup' ? keepLast : undefined,
    });
    await onRefreshConfig();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#2b3340] bg-[#161b22] p-5">
        <div>
          <h2 className="text-base font-semibold text-white">World Backups</h2>
          <p className="text-xs text-slate-400">
            Safely zips worlds, configs, whitelist, ops, and bans (even while the server is online).
          </p>
        </div>
        <button
          onClick={() => void handleCreate()}
          disabled={creating}
          className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          <Archive size={16} /> {creating ? 'Creating Backup...' : 'Create Backup Now'}
        </button>
      </div>

      {msg && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-300">{msg}</div>}

      {/* Backups List */}
      <div className="rounded-xl border border-[#2b3340] bg-[#161b22] p-5 space-y-2">
        {backups.length === 0 ? (
          <p className="text-xs text-slate-500">No backups created yet for this server.</p>
        ) : (
          backups.map((b) => (
            <div
              key={b.id}
              className="flex items-center justify-between rounded-lg border border-[#2b3340] bg-[#0e1116] px-4 py-3"
            >
              <div>
                <div className="font-mono text-xs font-semibold text-white">{b.fileName}</div>
                <div className="text-[11px] text-slate-400">
                  {(b.sizeBytes / 1024 / 1024).toFixed(2)} MB • {new Date(b.createdAt).toLocaleString()}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => void handleRestore(b.id)}
                  className="flex items-center gap-1 rounded-lg border border-[#2b3340] bg-[#161b22] px-3 py-1.5 text-xs text-slate-200 hover:border-emerald-500"
                >
                  <RotateCcw size={13} /> Restore
                </button>
                <button
                  onClick={() => void window.localcraft.deleteBackup(server.id, b.id).then(load)}
                  className="rounded-lg border border-rose-500/30 p-1.5 text-rose-400 hover:bg-rose-500/10"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Scheduled Auto-Backups & Restarts */}
      <div className="rounded-xl border border-[#2b3340] bg-[#161b22] p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Clock size={16} className="text-sky-400" /> Scheduled Tasks
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-xs text-slate-400">Every (minutes)</label>
            <input
              type="number"
              min={15}
              value={intervalMin}
              onChange={(e) => setIntervalMin(Number(e.target.value))}
              className="w-28 rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-xs text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Keep last backups</label>
            <input
              type="number"
              min={1}
              value={keepLast}
              onChange={(e) => setKeepLast(Number(e.target.value))}
              className="w-24 rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-xs text-white"
            />
          </div>
          <button
            onClick={() => void addSchedule('backup')}
            className="flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
          >
            <Plus size={14} /> Set Auto-Backup
          </button>
          <button
            onClick={() => void addSchedule('restart')}
            className="flex items-center gap-1 rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500"
          >
            <Plus size={14} /> Set Auto-Restart
          </button>
        </div>

        {serverSchedules.length > 0 && (
          <div className="space-y-2 pt-1">
            {serverSchedules.map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between rounded-lg border border-[#2b3340] bg-[#0e1116] px-3.5 py-2 text-xs"
              >
                <span className="text-slate-200">
                  Auto-<strong className="capitalize">{t.type}</strong> every {t.intervalMinutes} min
                  {t.keepLastBackups ? ` (keep ${t.keepLastBackups})` : ''}
                </span>
                <button
                  onClick={() => void window.localcraft.deleteSchedule(t.id).then(onRefreshConfig)}
                  className="text-rose-400 hover:text-rose-300"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
