import React, { useEffect, useState } from 'react';
import { X, Download, ShieldAlert, Cpu } from 'lucide-react';
import type { ServerEngine, ServerProfile } from '../types/server';

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (server: ServerProfile) => void;
}

export const CreateServerModal: React.FC<Props> = ({ open, onClose, onCreated }) => {
  const [name, setName] = useState('Friends Survival');
  const [engine, setEngine] = useState<ServerEngine>('paper');
  const [versions, setVersions] = useState<string[]>(['1.21.4', '1.21.1', '1.20.4', '1.20.1', '1.16.5']);
  const [mcVersion, setMcVersion] = useState('1.21.1');
  const [ramMaxMb, setRamMaxMb] = useState(4096);
  const [crackedMode, setCrackedMode] = useState(false);
  const [eulaAccepted, setEulaAccepted] = useState(true);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [creating, setCreating] = useState(false);
  const [progress, setProgress] = useState<{ label: string; percent: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoadingVersions(true);
    window.localcraft
      .getVersions(engine)
      .then((list) => {
        if (list.length > 0) {
          setVersions(list);
          setMcVersion(list[0]);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingVersions(false));
  }, [engine, open]);

  useEffect(() => {
    const unsub = window.localcraft.onDownloadProgress((data) => setProgress(data));
    return unsub;
  }, []);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eulaAccepted) {
      setError('Accept the Minecraft EULA to host a server');
      return;
    }
    setError(null);
    setCreating(true);
    setProgress({ label: 'Preparing Java & server files', percent: 5 });
    try {
      const profile = await window.localcraft.createServer({
        name: name.trim() || 'Minecraft Server',
        engine,
        mcVersion,
        ramMinMb: Math.min(2048, ramMaxMb),
        ramMaxMb,
        crackedMode,
        eulaAccepted,
      });
      onCreated(profile);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setCreating(false);
      setProgress(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-white/[0.08] bg-[#16171a] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
          <h2 className="text-base font-medium text-white">Create server</h2>
          <button onClick={onClose} disabled={creating} className="text-zinc-400 hover:text-white">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div>
            <label className="mb-1.5 block text-xs text-zinc-400">Server name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-2 text-sm text-white focus:border-white/25 focus:outline-none"
              placeholder="Friends SMP"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(['paper', 'vanilla', 'fabric', 'forge'] as ServerEngine[]).map((eng) => (
              <button
                key={eng}
                type="button"
                onClick={() => setEngine(eng)}
                className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                  engine === eng
                    ? 'border-[#f2c94c]/60 bg-[#f2c94c]/10 text-white'
                    : 'border-white/[0.07] bg-[#101113] text-zinc-400 hover:border-white/20'
                }`}
              >
                <div className="text-sm font-medium capitalize">{eng}</div>
                <div className="text-[11px] text-zinc-500">
                  {eng === 'paper'
                    ? 'Plugins + fast'
                    : eng === 'vanilla'
                      ? 'Official JAR'
                      : eng === 'fabric'
                        ? 'Mods + light'
                        : 'Modded'}
                </div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1.5 block text-xs text-zinc-400">Minecraft version</label>
              <select
                value={mcVersion}
                onChange={(e) => setMcVersion(e.target.value)}
                disabled={loadingVersions}
                className="w-full rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-2 text-sm text-white focus:border-white/25 focus:outline-none"
              >
                {versions.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-xs text-zinc-400">
                <Cpu size={13} strokeWidth={1.5} /> Memory: {(ramMaxMb / 1024).toFixed(1)} GB
              </label>
              <input
                type="range"
                min={1024}
                max={16384}
                step={512}
                value={ramMaxMb}
                onChange={(e) => setRamMaxMb(Number(e.target.value))}
                className="mt-2 w-full accent-[#f2c94c]"
              />
            </div>
          </div>

          <div className="flex items-start justify-between rounded-xl border border-white/[0.07] bg-[#101113] p-3.5">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-white">
                <ShieldAlert size={14} strokeWidth={1.5} className="text-amber-400" />
                Cracked mode (offline)
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                Allow cracked launchers via online-mode=false
              </p>
            </div>
            <input
              type="checkbox"
              checked={crackedMode}
              onChange={(e) => setCrackedMode(e.target.checked)}
              className="mt-1 h-4 w-4 accent-amber-500"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={eulaAccepted}
              onChange={(e) => setEulaAccepted(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            I accept the Mojang Minecraft EULA
          </label>

          {progress && (
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3">
              <div className="mb-1.5 flex justify-between text-xs text-emerald-300">
                <span>{progress.label}</span>
                <span className="tabular-nums">{progress.percent}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#101113]">
                <div
                  className="h-full bg-emerald-500 transition-[width] duration-200"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">{error}</div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={creating}
              className="rounded-lg border border-white/[0.08] px-4 py-2 text-xs text-zinc-300 hover:bg-white/[0.05]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="flex items-center gap-1.5 rounded-lg bg-[#f2c94c] px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-[#f5d46b] disabled:opacity-50"
            >
              <Download size={14} strokeWidth={1.75} />
              {creating ? 'Installing' : 'Create server'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
