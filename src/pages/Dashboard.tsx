import React, { useEffect, useState } from 'react';
import {
  Play,
  Square,
  RotateCw,
  Copy,
  Check,
  Cpu,
  HardDrive,
  Clock,
  Activity,
  FolderOpen,
  MoreVertical,
  Pause,
  Moon,
  Layers,
  Lock,
  Unlock,
  Flame,
  Sparkles,
  Power,
  ExternalLink,
  Radio,
} from 'lucide-react';
import type {
  AutoPauseMode,
  ChunkPreloadStatus,
  DimensionLocksConfig,
  NetworkSettings,
  PlayitStatus,
  ServerProfile,
  ServerTelemetry,
} from '../types/server';

interface Props {
  server: ServerProfile;
  telemetry?: ServerTelemetry;
  history: Array<{ cpu: number; ram: number }>;
  network: NetworkSettings;
  preloadStatus: ChunkPreloadStatus | null;
  onRefreshConfig: () => Promise<void>;
  onNavigate?: (tab: 'players' | 'network' | 'console' | 'map') => void;
  onOpenPreload: () => void;
}

function formatUptime(sec: number): string {
  if (sec <= 0) return '0s';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function toLocalDateTimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatCountdownLive(iso: string | null, nowMs: number): string {
  if (!iso) return 'Manual unlock';
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return 'Manual unlock';
  const diff = Math.max(0, Math.floor((target - nowMs) / 1000));
  if (diff <= 0) return 'Unlocking...';
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function buildSmoothPath(points: number[], width: number, height: number): string {
  if (points.length === 0) return `M 0 ${height} L ${width} ${height}`;
  if (points.length === 1) {
    const y = height - (points[0] / 100) * height;
    return `M 0 ${y} L ${width} ${y}`;
  }
  const stepX = width / (points.length - 1);
  const coords = points.map((val, i) => ({
    x: i * stepX,
    y: height - (Math.max(0, Math.min(100, val)) / 100) * (height - 16) - 8,
  }));

  let d = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const curr = coords[i];
    const next = coords[i + 1];
    const mx = (curr.x + next.x) / 2;
    d += ` C ${mx} ${curr.y}, ${mx} ${next.y}, ${next.x} ${next.y}`;
  }
  return d;
}

export const Dashboard: React.FC<Props> = ({
  server,
  telemetry,
  history,
  network,
  preloadStatus,
  onRefreshConfig,
  onNavigate,
  onOpenPreload,
}) => {
  const [copiedIp, setCopiedIp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pauseSecondsInput, setPauseSecondsInput] = useState(server.autoPauseSeconds ?? 60);
  const [playit, setPlayit] = useState<PlayitStatus | null>(null);
  const [inlineAddr, setInlineAddr] = useState(network.playitAddress || '');
  const [savingAddr, setSavingAddr] = useState(false);

  useEffect(() => {
    setInlineAddr(network.playitAddress || '');
  }, [network.playitAddress]);

  useEffect(() => {
    const poll = () => {
      void window.localcraft
        .getPlayitStatus()
        .then(setPlayit)
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 3000);
    return () => clearInterval(timer);
  }, []);

  const handleSaveInlinePlayit = async () => {
    if (!inlineAddr.trim()) return;
    setSavingAddr(true);
    try {
      await window.localcraft.updateNetwork({
        connectionMode: 'playit',
        playitAddress: inlineAddr.trim(),
        autoStartPlayit: true,
      });
      await onRefreshConfig();
    } finally {
      setSavingAddr(false);
    }
  };

  const handleSwitchToPlayit = async () => {
    await window.localcraft.updateNetwork({
      connectionMode: 'playit',
      autoStartPlayit: true,
    });
    void window.localcraft.startPlayit().catch(() => {});
    await onRefreshConfig();
  };

  useEffect(() => {
    setPauseSecondsInput(server.autoPauseSeconds ?? 60);
  }, [server.id, server.autoPauseSeconds]);

  const locks: DimensionLocksConfig = server.dimensionLocks ?? {
    nether: { locked: false, unlockAt: null },
    end: { locked: false, unlockAt: null },
    bypassOps: false,
  };

  useEffect(() => {
    if (!locks.nether.locked && !locks.end.locked) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [locks.nether.locked, locks.end.locked]);

  const status = telemetry?.status ?? 'offline';
  const isRunning = status === 'online' || status === 'starting' || status === 'stopping';
  const isPaused = status === 'paused';

  const cleanDomain = network.duckDnsDomain.trim().replace(/\.duckdns\.org$/i, '');
  const friendAddress =
    network.connectionMode === 'playit'
      ? network.playitAddress.trim() || 'Set playit.gg address in Network'
      : cleanDomain
        ? server.port === 25565
          ? `${cleanDomain}.duckdns.org`
          : `${cleanDomain}.duckdns.org:${server.port}`
        : `localhost:${server.port}`;

  const runLifecycle = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const updateLocks = async (next: DimensionLocksConfig) => {
    await window.localcraft.updateDimensionLocks(server.id, next);
    await onRefreshConfig();
  };

  const toggleDimensionLock = async (dim: 'nether' | 'end') => {
    const curr = locks[dim];
    const nextLocked = !curr.locked;
    const defaultUnlock = nextLocked && !curr.unlockAt ? new Date(Date.now() + 24 * 3600_000).toISOString() : curr.unlockAt;
    await updateLocks({
      ...locks,
      [dim]: {
        locked: nextLocked,
        unlockAt: nextLocked ? defaultUnlock : null,
      },
    });
  };

  const setDimensionUnlockPreset = async (dim: 'nether' | 'end', hoursFromNow: number | null) => {
    const unlockAt = hoursFromNow === null ? null : new Date(Date.now() + hoursFromNow * 3600_000).toISOString();
    await updateLocks({
      ...locks,
      [dim]: { locked: true, unlockAt },
    });
  };

  const setDimensionUnlockDateTime = async (dim: 'nether' | 'end', localValue: string) => {
    const unlockAt = localValue ? new Date(localValue).toISOString() : null;
    await updateLocks({
      ...locks,
      [dim]: { locked: true, unlockAt },
    });
  };

  const updatePowerSetting = async (patch: Partial<ServerProfile>) => {
    await window.localcraft.updateServer(server.id, patch);
    await onRefreshConfig();
  };

  const cpuSeries = history.length > 1 ? history.map((h) => h.cpu) : [0, 0, 0, 0, 0, 0];
  const ramSeries = history.length > 1 ? history.map((h) => h.ram) : [0, 0, 0, 0, 0, 0];
  const chartW = 540;
  const chartH = 148;
  const cpuPath = buildSmoothPath(cpuSeries, chartW, chartH);
  const ramPath = buildSmoothPath(ramSeries, chartW, chartH);

  const ramPct =
    server.ramMaxMb > 0 ? Math.min(100, Math.round(((telemetry?.ramUsedMb ?? 0) / server.ramMaxMb) * 100)) : 0;

  return (
    <div className="space-y-5">
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">{error}</div>
      )}

      {/* Live Chunk Preloader Banner (when active) */}
      {preloadStatus?.running && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f2c94c]/35 bg-[#f2c94c]/10 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Layers size={16} className="shrink-0 text-[#f2c94c]" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs">
                <span className="truncate font-medium text-white">{preloadStatus.message}</span>
                <span className="ml-2 shrink-0 tabular-nums font-mono font-semibold text-[#f2c94c]">
                  {preloadStatus.percent.toFixed(1)}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/40">
                <div
                  className="h-full rounded-full bg-[#f2c94c] transition-[width] duration-300"
                  style={{ width: `${Math.min(100, preloadStatus.percent)}%` }}
                />
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenPreload}
            className="shrink-0 rounded-lg bg-[#f2c94c] px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-[#f5d46b]"
          >
            View progress
          </button>
        </div>
      )}

      {/* Paused / Sleeping Banner */}
      {isPaused && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-4 py-3">
          <div className="flex items-center gap-2.5 text-xs">
            <Moon size={16} className="shrink-0 text-sky-400" />
            <div>
              <div className="font-medium text-white">Server is paused (saving laptop CPU &amp; RAM)</div>
              <div className="text-[11px] text-sky-200/80">
                {telemetry?.pausedReason || 'Waiting for any player to join — will wake up automatically.'}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runLifecycle(() => window.localcraft.resumeServer(server.id))}
            className="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
          >
            <Play size={13} strokeWidth={2} /> Wake server now
          </button>
        </div>
      )}

      {/* Row 1: 4 Equal Compact Stat Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f5cba7] text-zinc-900">
              <Clock size={15} strokeWidth={1.75} />
            </div>
            <MoreVertical size={15} className="text-zinc-600" />
          </div>
          <div className="mt-5 text-xs text-zinc-400">Uptime</div>
          <div className="mt-1 flex items-baseline justify-between">
            <div className="tabular-nums text-xl font-medium text-white">
              {isPaused ? 'Paused' : formatUptime(telemetry?.uptimeSeconds ?? 0)}
            </div>
            <span
              className={`text-xs capitalize ${
                status === 'online' ? 'text-emerald-400' : status === 'paused' ? 'text-sky-400' : 'text-zinc-500'
              }`}
            >
              {status}
            </span>
          </div>
        </div>

        <div className="surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#10b981] text-zinc-950">
              <Cpu size={15} strokeWidth={1.75} />
            </div>
            <MoreVertical size={15} className="text-zinc-600" />
          </div>
          <div className="mt-5 text-xs text-zinc-400">CPU load</div>
          <div className="mt-1 flex items-baseline justify-between">
            <div className="tabular-nums text-xl font-medium text-white">
              {(telemetry?.cpuPercent ?? 0).toFixed(1)}%
            </div>
            <span className="tabular-nums text-xs text-emerald-400">
              {telemetry?.tps !== null && telemetry?.tps !== undefined ? `${telemetry.tps} TPS` : '20.0 TPS'}
            </span>
          </div>
        </div>

        <div className="surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f2c94c] text-zinc-950">
              <Activity size={15} strokeWidth={1.75} />
            </div>
            <MoreVertical size={15} className="text-zinc-600" />
          </div>
          <div className="mt-5 text-xs text-zinc-400">Memory</div>
          <div className="mt-1 flex items-baseline justify-between">
            <div className="tabular-nums text-xl font-medium text-white">{telemetry?.ramUsedMb ?? 0} MB</div>
            <span className="tabular-nums text-xs text-zinc-500">of {server.ramMaxMb} MB</span>
          </div>
        </div>

        <div className="surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#4c8bf5] text-white">
              <HardDrive size={15} strokeWidth={1.75} />
            </div>
            <MoreVertical size={15} className="text-zinc-600" />
          </div>
          <div className="mt-5 text-xs text-zinc-400">Storage</div>
          <div className="mt-1 flex items-baseline justify-between">
            <div className="tabular-nums text-xl font-medium text-white">
              {formatBytes(telemetry?.storageBytes ?? 0)}
            </div>
            <span className="text-xs text-zinc-500 uppercase">{server.engine}</span>
          </div>
        </div>
      </div>

      {/* Row 2: Donut Breakdown (1/3) + Live Performance Chart (2/3) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="surface-card rounded-2xl p-5 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-white">Server allocation</h2>
            <span className="rounded-md border border-white/[0.08] bg-[#1b1c20] px-2.5 py-1 text-[11px] text-zinc-300">
              {server.mcVersion}
            </span>
          </div>

          <div className="mt-6 flex items-center gap-6">
            <div className="relative flex h-28 w-28 shrink-0 items-center justify-center">
              <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                <circle cx="50" cy="50" r="38" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="12" />
                {isRunning && ramPct > 0 && (
                  <>
                    <circle
                      cx="50"
                      cy="50"
                      r="38"
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="12"
                      strokeDasharray={`${(ramPct / 100) * 238.7} 238.7`}
                      strokeLinecap="round"
                    />
                    {ramPct < 92 && (
                      <circle
                        cx="50"
                        cy="50"
                        r="38"
                        fill="none"
                        stroke="#f2c94c"
                        strokeWidth="12"
                        strokeDasharray={`${(Math.min(10, Math.max(3, Math.round(ramPct * 0.14))) / 100) * 238.7} 238.7`}
                        strokeDashoffset={`-${(ramPct / 100) * 238.7 + 6}`}
                        strokeLinecap="round"
                      />
                    )}
                  </>
                )}
              </svg>
              <div className="absolute text-center">
                <div className="tabular-nums text-base font-medium text-white">{isRunning ? ramPct : 0}%</div>
                <div className="text-[10px] text-zinc-500">RAM</div>
              </div>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex items-center gap-2 text-zinc-300">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>Active heap</span>
              </div>
              <div className="flex items-center gap-2 text-zinc-300">
                <span className="h-2 w-2 rounded-full bg-[#f2c94c]" />
                <span>JVM overhead</span>
              </div>
              <div className="flex items-center gap-2 text-zinc-300">
                <span className="h-2 w-2 rounded-full bg-[#4c8bf5]" />
                <span>Port {server.port}</span>
              </div>
              <div className="flex items-center gap-2 text-zinc-300">
                <span className="h-2 w-2 rounded-full bg-zinc-500" />
                <span>{server.crackedMode ? 'Cracked mode' : 'Premium mode'}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="surface-card rounded-2xl p-5 lg:col-span-8">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-5">
              <h2 className="text-sm font-medium text-white">Performance</h2>
              <div className="flex items-center gap-4 text-xs text-zinc-400">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" /> CPU %
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#f2c94c]" /> RAM %
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {telemetry?.autoPauseInSeconds !== null && telemetry?.autoPauseInSeconds !== undefined && status === 'online' && (
                <span className="tabular-nums flex items-center gap-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-300">
                  <Moon size={11} /> Auto-pausing in {telemetry.autoPauseInSeconds}s
                </span>
              )}
              <span className="rounded-md border border-white/[0.08] bg-[#1b1c20] px-2.5 py-1 text-[11px] text-zinc-300">
                Live 2s
              </span>
            </div>
          </div>

          <div className="mt-4">
            <svg viewBox={`0 0 ${chartW} ${chartH}`} className="h-40 w-full overflow-visible">
              <defs>
                <linearGradient id="ramFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f2c94c" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#f2c94c" stopOpacity="0" />
                </linearGradient>
              </defs>
              {[0.25, 0.5, 0.75].map((pct) => (
                <line
                  key={pct}
                  x1="0"
                  y1={chartH * pct}
                  x2={chartW}
                  y2={chartH * pct}
                  stroke="rgba(255,255,255,0.05)"
                  strokeDasharray="3 3"
                />
              ))}
              <path d={`${ramPath} L ${chartW} ${chartH} L 0 ${chartH} Z`} fill="url(#ramFill)" />
              <path d={ramPath} fill="none" stroke="#f2c94c" strokeWidth="2" />
              <path d={cpuPath} fill="none" stroke="#10b981" strokeWidth="2" />
            </svg>
          </div>
        </div>
      </div>

      {/* Row 3: Players Table (Left) + Quick Connect & Server Controls (Right) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="surface-card rounded-2xl p-5 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-medium text-white">Online players</h2>
            <button
              onClick={() => onNavigate?.('players')}
              className="rounded-md border border-white/[0.08] bg-[#1b1c20] px-2.5 py-1 text-[11px] text-zinc-300 hover:text-white"
            >
              Inspect all
            </button>
          </div>

          <div className="grid grid-cols-12 border-b border-white/[0.06] pb-2 text-xs text-zinc-500">
            <div className="col-span-5">Player</div>
            <div className="col-span-3">Engine</div>
            <div className="col-span-2">Port</div>
            <div className="col-span-2 text-right">Status</div>
          </div>

          {telemetry && telemetry.onlinePlayers.length > 0 ? (
            <div className="divide-y divide-white/[0.05]">
              {telemetry.onlinePlayers.slice(0, 5).map((name) => (
                <div key={name} className="grid grid-cols-12 items-center py-3 text-xs">
                  <div className="col-span-5 flex items-center gap-2.5 text-white">
                    <img
                      src={`https://mc-heads.net/avatar/${encodeURIComponent(name)}/24`}
                      alt={name}
                      className="h-6 w-6 rounded-full bg-zinc-800"
                    />
                    <span className="font-medium">{name}</span>
                  </div>
                  <div className="col-span-3 capitalize text-zinc-400">{server.engine}</div>
                  <div className="col-span-2 font-mono tabular-nums text-zinc-400">{server.port}</div>
                  <div className="col-span-2 text-right text-emerald-400">Online</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center text-xs text-zinc-500">
              No players currently online ({telemetry?.onlinePlayers.length ?? 0} / {telemetry?.maxPlayers ?? 20})
            </div>
          )}
        </div>

        {/* Quick Connect & Controls Card */}
        <div className="surface-card rounded-2xl p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-medium text-white">Quick connect</h2>
                {network.connectionMode === 'playit' && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium ${
                      playit?.state === 'connected'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    <Radio size={10} />
                    {playit?.state === 'connected' ? 'playit.gg live' : 'playit.gg offline'}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-zinc-500">
                {network.connectionMode === 'playit'
                  ? 'Share with friends — no port forwarding needed'
                  : 'DuckDNS requires router port forwarding (or switch to playit.gg)'}
              </p>
            </div>
            <button
              onClick={() => void window.localcraft.openServerFolder(server.id)}
              className="text-zinc-400 hover:text-white"
              title="Open server folder"
            >
              <FolderOpen size={16} strokeWidth={1.5} />
            </button>
          </div>

          <div className="mt-4">
            {network.connectionMode === 'playit' && !network.playitAddress.trim() ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span>Paste your playit.gg address once</span>
                  <button
                    type="button"
                    onClick={() => void window.localcraft.openExternalUrl('https://playit.gg/account/tunnels')}
                    className="inline-flex items-center gap-1 text-[#f2c94c] hover:underline"
                  >
                    Open playit.gg <ExternalLink size={11} />
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={inlineAddr}
                    onChange={(e) => setInlineAddr(e.target.value)}
                    placeholder="example.gl.joinmc.link"
                    className="flex-1 rounded-xl border border-white/[0.08] bg-[#101113] px-3 py-2 font-mono text-xs text-white focus:border-white/25 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveInlinePlayit()}
                    disabled={savingAddr || !inlineAddr.trim()}
                    className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    Save
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-1.5 flex items-center justify-between text-xs text-zinc-400">
                  <span>Friend address</span>
                  {network.connectionMode !== 'playit' && (
                    <button
                      type="button"
                      onClick={() => void handleSwitchToPlayit()}
                      className="text-[11px] font-medium text-[#f2c94c] hover:underline"
                    >
                      Use playit.gg (just works) →
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#101113] px-3.5 py-2.5">
                  <span className="truncate font-mono text-xs tabular-nums text-white">{friendAddress}</span>
                  <button
                    onClick={() => {
                      void navigator.clipboard.writeText(friendAddress);
                      setCopiedIp(true);
                      setTimeout(() => setCopiedIp(false), 2000);
                    }}
                    className="ml-2 flex items-center gap-1 text-xs text-zinc-400 hover:text-white"
                  >
                    {copiedIp ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                    <span>{copiedIp ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </>
            )}
          </div>

          <div className="mt-4 space-y-2.5">
            <div className="grid grid-cols-2 gap-2.5">
              {isRunning ? (
                <>
                  <button
                    onClick={() => void runLifecycle(() => window.localcraft.pauseServer(server.id))}
                    disabled={busy || status !== 'online'}
                    className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-sky-500/30 bg-sky-500/10 text-xs font-medium text-sky-300 transition-colors hover:bg-sky-500/20 disabled:opacity-50"
                  >
                    <Pause size={13} strokeWidth={1.75} /> Pause (Sleep)
                  </button>
                  <button
                    onClick={() => void runLifecycle(() => window.localcraft.stopServer(server.id))}
                    disabled={busy}
                    className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-rose-500 text-xs font-semibold text-white transition-colors hover:bg-rose-400 disabled:opacity-50"
                  >
                    <Square size={13} strokeWidth={2} /> Stop server
                  </button>
                </>
              ) : isPaused ? (
                <>
                  <button
                    onClick={() => void runLifecycle(() => window.localcraft.resumeServer(server.id))}
                    disabled={busy}
                    className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#f2c94c] text-xs font-semibold text-zinc-950 transition-colors hover:bg-[#f5d46b] disabled:opacity-50"
                  >
                    <Play size={14} strokeWidth={2} /> Wake server
                  </button>
                  <button
                    onClick={() => void runLifecycle(() => window.localcraft.stopServer(server.id))}
                    disabled={busy}
                    className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#1b1c20] text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.07] disabled:opacity-50"
                  >
                    <Square size={13} strokeWidth={1.75} /> Stop fully
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={() => onNavigate?.('console')}
                    className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#1b1c20] text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.07]"
                  >
                    Open console
                  </button>
                  <button
                    onClick={() => void runLifecycle(() => window.localcraft.startServer(server.id))}
                    disabled={busy}
                    className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#f2c94c] text-xs font-semibold text-zinc-950 transition-colors hover:bg-[#f5d46b] disabled:opacity-50"
                  >
                    <Play size={14} strokeWidth={2} /> Start server
                  </button>
                </>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onOpenPreload}
                className={`flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-medium transition-colors ${
                  preloadStatus?.running
                    ? 'border-[#f2c94c]/50 bg-[#f2c94c]/15 text-[#f2c94c]'
                    : 'border-white/[0.08] bg-[#1b1c20] text-zinc-200 hover:border-white/20 hover:text-white'
                }`}
              >
                <Layers size={14} strokeWidth={1.6} />
                {preloadStatus?.running ? `Pre-loading ${preloadStatus.percent.toFixed(0)}%` : 'Pre-load chunks'}
              </button>
              {isRunning ? (
                <button
                  onClick={() => void runLifecycle(() => window.localcraft.restartServer(server.id))}
                  disabled={busy}
                  className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#1b1c20] text-xs font-medium text-zinc-300 transition-colors hover:bg-white/[0.07] disabled:opacity-50"
                >
                  <RotateCw size={13} strokeWidth={1.6} /> Restart
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate?.('map')}
                  className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#1b1c20] text-xs font-medium text-zinc-300 transition-colors hover:bg-white/[0.07]"
                >
                  Open world map
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Row 4: Dimension Locks (Nether & End) + Laptop Auto-Pause & Power */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Dimension Locks */}
        <div className="surface-card rounded-2xl p-5 lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium text-white">Dimension locks (Nether &amp; The End)</h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Lock portals until a scheduled date &amp; time — unlocks live with an in-game announcement
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-400">
              <input
                type="checkbox"
                checked={locks.bypassOps}
                onChange={(e) => void updateLocks({ ...locks, bypassOps: e.target.checked })}
                className="h-3.5 w-3.5 accent-[#f2c94c]"
              />
              OP bypass
            </label>
          </div>

          <div className="space-y-3">
            {(
              [
                {
                  key: 'nether' as const,
                  label: 'The Nether',
                  icon: <Flame size={15} className="text-orange-400" />,
                  rule: locks.nether,
                },
                {
                  key: 'end' as const,
                  label: 'The End',
                  icon: <Sparkles size={15} className="text-violet-400" />,
                  rule: locks.end,
                },
              ]
            ).map(({ key, label, icon, rule }) => (
              <div
                key={key}
                className="rounded-xl border border-white/[0.07] bg-[#101113] p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {icon}
                    <span className="text-xs font-medium text-white">{label}</span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                        rule.locked
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {rule.locked ? `Locked • ${formatCountdownLive(rule.unlockAt, nowMs)}` : 'Open'}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => void toggleDimensionLock(key)}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                      rule.locked
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                    }`}
                  >
                    {rule.locked ? <Unlock size={12} /> : <Lock size={12} />}
                    {rule.locked ? 'Unlock now' : 'Lock'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="datetime-local"
                    value={toLocalDateTimeInput(rule.unlockAt)}
                    onChange={(e) => void setDimensionUnlockDateTime(key, e.target.value)}
                    className="rounded-lg border border-white/[0.08] bg-[#16171a] px-2.5 py-1 font-mono text-[11px] text-zinc-200 focus:border-white/25 focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-1">
                    {[
                      { lbl: '+1h', hrs: 1 },
                      { lbl: '+6h', hrs: 6 },
                      { lbl: '+24h', hrs: 24 },
                      { lbl: 'Manual', hrs: null },
                    ].map((p) => (
                      <button
                        key={p.lbl}
                        type="button"
                        onClick={() => void setDimensionUnlockPreset(key, p.hrs)}
                        className="rounded-md border border-white/[0.07] bg-[#16171a] px-2 py-1 text-[11px] text-zinc-400 hover:border-white/20 hover:text-white"
                      >
                        {p.lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Auto-Pause & Laptop Power */}
        <div className="surface-card rounded-2xl p-5 lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-medium text-white">Auto-pause &amp; laptop power</h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Pauses automatically when empty — even with Always-On
              </p>
            </div>
            <Moon size={16} className="text-sky-400" />
          </div>

          <div className="space-y-3">
            {/* Auto-pause after 60s empty */}
            <div className="rounded-xl border border-white/[0.07] bg-[#101113] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-white">
                  <input
                    type="checkbox"
                    checked={server.autoPauseEnabled !== false}
                    onChange={(e) => void updatePowerSetting({ autoPauseEnabled: e.target.checked })}
                    className="h-4 w-4 accent-sky-400"
                  />
                  Auto-pause when 0 players online
                </label>
                <span className="tabular-nums font-mono text-[11px] text-sky-300">
                  {server.autoPauseSeconds ?? 60}s
                </span>
              </div>

              {server.autoPauseEnabled !== false && (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-zinc-400">Idle delay:</span>
                    <input
                      type="number"
                      min={15}
                      max={3600}
                      value={pauseSecondsInput}
                      onChange={(e) => setPauseSecondsInput(Math.max(15, Number(e.target.value) || 60))}
                      onBlur={() => void updatePowerSetting({ autoPauseSeconds: Math.max(15, pauseSecondsInput) })}
                      className="tabular-nums w-20 rounded-lg border border-white/[0.08] bg-[#16171a] px-2 py-1 font-mono text-xs text-white"
                    />
                    <span className="text-[11px] text-zinc-500">sec</span>
                    <div className="ml-auto flex gap-1">
                      {[30, 60, 120].map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => {
                            setPauseSecondsInput(s);
                            void updatePowerSetting({ autoPauseSeconds: s });
                          }}
                          className={`rounded-md border px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                            (server.autoPauseSeconds ?? 60) === s
                              ? 'border-sky-400/50 bg-sky-500/15 text-sky-300'
                              : 'border-white/[0.07] bg-[#16171a] text-zinc-400 hover:text-white'
                          }`}
                        >
                          {s}s
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        {
                          id: 'hibernate' as AutoPauseMode,
                          title: 'Sleep (0 MB RAM)',
                          sub: 'Auto-wakes on join',
                        },
                        {
                          id: 'tick_freeze' as AutoPauseMode,
                          title: 'Tick freeze',
                          sub: '0% ticks, instant join',
                        },
                      ]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => void updatePowerSetting({ autoPauseMode: m.id })}
                        className={`rounded-lg border p-2 text-left transition-colors ${
                          (server.autoPauseMode ?? 'hibernate') === m.id
                            ? 'border-sky-400/50 bg-sky-500/10 text-white'
                            : 'border-white/[0.07] bg-[#16171a] text-zinc-400 hover:text-white'
                        }`}
                      >
                        <div className="text-[11px] font-medium">{m.title}</div>
                        <div className="text-[10px] text-zinc-500">{m.sub}</div>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Always-On Toggle */}
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/[0.07] bg-[#101113] p-3.5 text-xs">
              <input
                type="checkbox"
                checked={Boolean(server.alwaysOn)}
                onChange={(e) =>
                  void updatePowerSetting({
                    alwaysOn: e.target.checked,
                    autoRestart: e.target.checked ? true : server.autoRestart,
                  })
                }
                className="mt-0.5 h-4 w-4 accent-[#f2c94c]"
              />
              <div>
                <div className="flex items-center gap-1.5 font-medium text-white">
                  <Power size={13} className="text-[#f2c94c]" /> Always On mode
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-400">
                  Auto-starts on app launch &amp; recovers crashes. Still pauses after {server.autoPauseSeconds ?? 60}s
                  when empty to keep your laptop cool!
                </div>
              </div>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
