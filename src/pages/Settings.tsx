import React, { useEffect, useState } from 'react';
import { Save, ShieldAlert, Trash2 } from 'lucide-react';
import type { AutoPauseMode, ServerProfile } from '../types/server';

interface Props {
  server: ServerProfile;
  onRefreshConfig: () => Promise<void>;
  onRequestDelete: (server: ServerProfile) => void;
}

export const Settings: React.FC<Props> = ({ server, onRefreshConfig, onRequestDelete }) => {
  const [props, setProps] = useState<Record<string, string>>({});
  const [ramMaxMb, setRamMaxMb] = useState(server.ramMaxMb);
  const [port, setPort] = useState(server.port);
  const [crackedMode, setCrackedMode] = useState(server.crackedMode);
  const [useAikarsFlags, setUseAikarsFlags] = useState(server.useAikarsFlags);
  const [autoRestart, setAutoRestart] = useState(server.autoRestart);
  const [alwaysOn, setAlwaysOn] = useState(Boolean(server.alwaysOn));
  const [autoPauseEnabled, setAutoPauseEnabled] = useState(server.autoPauseEnabled !== false);
  const [autoPauseSeconds, setAutoPauseSeconds] = useState(server.autoPauseSeconds ?? 60);
  const [autoPauseMode, setAutoPauseMode] = useState<AutoPauseMode>(server.autoPauseMode ?? 'hibernate');
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setRamMaxMb(server.ramMaxMb);
    setPort(server.port);
    setCrackedMode(server.crackedMode);
    setUseAikarsFlags(server.useAikarsFlags);
    setAutoRestart(server.autoRestart);
    setAlwaysOn(Boolean(server.alwaysOn));
    setAutoPauseEnabled(server.autoPauseEnabled !== false);
    setAutoPauseSeconds(server.autoPauseSeconds ?? 60);
    setAutoPauseMode(server.autoPauseMode ?? 'hibernate');
    void window.localcraft.getProperties(server.id).then(setProps);
  }, [server]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const updatedProps = {
      ...props,
      'online-mode': crackedMode ? 'false' : 'true',
      'server-port': String(port),
    };
    await window.localcraft.saveProperties(server.id, updatedProps);
    await window.localcraft.updateServer(server.id, {
      ramMaxMb,
      ramMinMb: Math.min(2048, ramMaxMb),
      port,
      crackedMode,
      useAikarsFlags,
      autoRestart,
      alwaysOn,
      autoPauseEnabled,
      autoPauseSeconds: Math.max(15, autoPauseSeconds),
      autoPauseMode,
    });
    await onRefreshConfig();
    setSavedMsg('Settings saved! Restart the server if it is currently running.');
    setTimeout(() => setSavedMsg(null), 4000);
  };

  return (
    <form onSubmit={handleSave} className="space-y-5">
      {/* Cracked vs Premium Card */}
      <div className="flex items-start justify-between rounded-xl border border-amber-500/30 bg-amber-500/5 p-5">
        <div>
          <div className="flex items-center gap-2 text-base font-semibold text-white">
            <ShieldAlert size={18} className="text-amber-400" />
            Cracked / Non-Premium Mode (`online-mode={crackedMode ? 'false' : 'true'}`)
          </div>
          <p className="mt-1 text-xs text-slate-300">
            Turn ON to let cracked Minecraft launchers join. Turn OFF for Mojang/Microsoft account verification only.
          </p>
        </div>
        <label className="relative inline-flex cursor-pointer items-center">
          <input
            type="checkbox"
            checked={crackedMode}
            onChange={(e) => setCrackedMode(e.target.checked)}
            className="h-5 w-5 accent-amber-500"
          />
        </label>
      </div>

      {/* JVM & Runtime */}
      <div className="rounded-xl border border-[#2b3340] bg-[#161b22] p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white">Runtime & Performance</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              Max RAM: {(ramMaxMb / 1024).toFixed(1)} GB ({ramMaxMb} MB)
            </label>
            <input
              type="range"
              min={1024}
              max={16384}
              step={512}
              value={ramMaxMb}
              onChange={(e) => setRamMaxMb(Number(e.target.value))}
              className="w-full accent-emerald-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Server Port (unique per running server)</label>
            <input
              type="number"
              value={port}
              onChange={(e) => setPort(Number(e.target.value))}
              className="w-full rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-sm text-white"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-6 pt-1 text-xs text-slate-300">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={useAikarsFlags}
              onChange={(e) => setUseAikarsFlags(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            Use Aikar&apos;s GC Flags (recommended for Paper)
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={autoRestart}
              onChange={(e) => setAutoRestart(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            Auto-Restart on Crash
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={alwaysOn}
              onChange={(e) => setAlwaysOn(e.target.checked)}
              className="h-4 w-4 accent-amber-400"
            />
            Always On (auto-start on launch)
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={autoPauseEnabled}
              onChange={(e) => setAutoPauseEnabled(e.target.checked)}
              className="h-4 w-4 accent-sky-400"
            />
            Auto-Pause when empty (even with Always On)
          </label>
        </div>

        {autoPauseEnabled && (
          <div className="grid grid-cols-1 gap-4 pt-2 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Auto-Pause Idle Delay (seconds)</label>
              <input
                type="number"
                min={15}
                max={3600}
                value={autoPauseSeconds}
                onChange={(e) => setAutoPauseSeconds(Math.max(15, Number(e.target.value) || 60))}
                className="w-full rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Auto-Pause Mode</label>
              <select
                value={autoPauseMode}
                onChange={(e) => setAutoPauseMode(e.target.value as AutoPauseMode)}
                className="w-full rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-sm text-white"
              >
                <option value="hibernate">Sleep / Hibernate (0 MB RAM, Wake-on-Join)</option>
                <option value="tick_freeze">Tick Freeze (0% tick load, Instant Join)</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* server.properties Editor */}
      <div className="rounded-xl border border-[#2b3340] bg-[#161b22] p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white">server.properties</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-slate-400">MOTD (Server Description)</label>
            <input
              type="text"
              value={props['motd'] ?? ''}
              onChange={(e) => setProps({ ...props, motd: e.target.value })}
              className="w-full rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Max Players</label>
            <input
              type="number"
              value={props['max-players'] ?? '20'}
              onChange={(e) => setProps({ ...props, 'max-players': e.target.value })}
              className="w-full rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Gamemode</label>
            <select
              value={props['gamemode'] ?? 'survival'}
              onChange={(e) => setProps({ ...props, gamemode: e.target.value })}
              className="w-full rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-sm text-white"
            >
              <option value="survival">Survival</option>
              <option value="creative">Creative</option>
              <option value="adventure">Adventure</option>
              <option value="spectator">Spectator</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Difficulty</label>
            <select
              value={props['difficulty'] ?? 'normal'}
              onChange={(e) => setProps({ ...props, difficulty: e.target.value })}
              className="w-full rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-sm text-white"
            >
              <option value="peaceful">Peaceful</option>
              <option value="easy">Easy</option>
              <option value="normal">Normal</option>
              <option value="hard">Hard</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">View Distance (chunks)</label>
            <input
              type="number"
              value={props['view-distance'] ?? '10'}
              onChange={(e) => setProps({ ...props, 'view-distance': e.target.value })}
              className="w-full rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">World Seed (blank = random)</label>
            <input
              type="text"
              value={props['level-seed'] ?? ''}
              onChange={(e) => setProps({ ...props, 'level-seed': e.target.value })}
              className="w-full rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-sm text-white"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-6 pt-2 text-xs text-slate-300">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={props['pvp'] !== 'false'}
              onChange={(e) => setProps({ ...props, pvp: e.target.checked ? 'true' : 'false' })}
              className="h-4 w-4 accent-emerald-500"
            />
            PvP Enabled
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={props['white-list'] === 'true'}
              onChange={(e) => setProps({ ...props, 'white-list': e.target.checked ? 'true' : 'false' })}
              className="h-4 w-4 accent-emerald-500"
            />
            Whitelist Enforced
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={props['allow-nether'] !== 'false'}
              onChange={(e) => setProps({ ...props, 'allow-nether': e.target.checked ? 'true' : 'false' })}
              className="h-4 w-4 accent-emerald-500"
            />
            Allow Nether
          </label>
        </div>
      </div>

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => onRequestDelete(server)}
          className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
        >
          <Trash2 size={14} /> Delete Server
        </button>

        <div className="flex items-center gap-3">
          {savedMsg && <span className="text-xs text-emerald-400">{savedMsg}</span>}
          <button
            type="submit"
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
          >
            <Save size={15} /> Save Settings
          </button>
        </div>
      </div>
    </form>
  );
};
