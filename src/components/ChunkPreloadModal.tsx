import React, { useCallback, useEffect, useState } from 'react';
import {
  Cpu,
  Download,
  HardDrive,
  Layers,
  Pause,
  Play,
  ShieldBan,
  Square,
  Timer,
  X,
  Zap,
} from 'lucide-react';
import type {
  ChunkPreloadEstimate,
  ChunkPreloadStatus,
  ServerProfile,
  ServerStatus,
} from '../types/server';

interface Props {
  open: boolean;
  server: ServerProfile;
  serverStatus: ServerStatus;
  preloadStatus: ChunkPreloadStatus | null;
  onClose: () => void;
  onStartServer?: () => Promise<void>;
}

function formatDuration(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return 'Calculating...';
  if (sec <= 0) return 'Done';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `~${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `~${m}m ${String(r).padStart(2, '0')}s`;
  return `~${r}s`;
}

export const ChunkPreloadModal: React.FC<Props> = ({
  open,
  server,
  serverStatus,
  preloadStatus,
  onClose,
  onStartServer,
}) => {
  const [dimension, setDimension] = useState<'overworld' | 'nether' | 'end'>('overworld');
  const [radiusBlocks, setRadiusBlocks] = useState(1000);
  const [kickPlayers, setKickPlayers] = useState(true);
  const [estimate, setEstimate] = useState<ChunkPreloadEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [installingChunky, setInstallingChunky] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isRunning = Boolean(preloadStatus?.running);

  const refreshEstimate = useCallback(async () => {
    setEstimating(true);
    try {
      const est = await window.localcraft.estimatePreload(server.id, {
        dimension,
        radiusBlocks,
        kickPlayers,
      });
      setEstimate(est);
    } catch {
      // ignore
    } finally {
      setEstimating(false);
    }
  }, [server.id, dimension, radiusBlocks, kickPlayers]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    const t = setTimeout(() => void refreshEstimate(), 120);
    return () => clearTimeout(t);
  }, [open, refreshEstimate]);

  if (!open) return null;

  const handleStart = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await window.localcraft.startPreload(server.id, {
        dimension,
        radiusBlocks,
        kickPlayers,
      });
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleInstallChunky = async () => {
    setError(null);
    setNotice(null);
    setInstallingChunky(true);
    try {
      const res = await window.localcraft.installChunky(server.id);
      setNotice(res.message);
      await refreshEstimate();
    } catch (err) {
      setError(String(err));
    } finally {
      setInstallingChunky(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-xl rounded-2xl border border-white/[0.08] bg-[#16171a] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#f2c94c]/15 text-[#f2c94c]">
              <Layers size={16} strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="text-base font-medium text-white">Pre-load world chunks</h2>
              <p className="text-[11px] text-zinc-400">
                Pre-generate terrain using all CPU cores so gameplay never lags on low-spec laptops
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-zinc-400 hover:text-white">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <div className="space-y-4 p-6">
          {/* Multi-core Engine Strip */}
          {estimate && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#101113] p-3.5">
              <div className="flex items-center gap-2.5">
                <Cpu size={16} strokeWidth={1.75} className="text-emerald-400" />
                <div>
                  <div className="flex items-center gap-2 text-xs font-medium text-white">
                    <span>Using all {estimate.totalCores} CPU threads</span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                        estimate.chunkyInstalled
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-[#f2c94c]/15 text-[#f2c94c]'
                      }`}
                    >
                      {estimate.chunkyInstalled ? 'Chunky All-Core Turbo' : 'Built-in All-Core Parallel'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">
                    {estimate.chunkyInstalled
                      ? 'Chunky async multi-threaded generator detected and ready.'
                      : estimate.chunkySupported
                        ? 'Works right now with parallel multi-core batches — or install Chunky for even faster async gen.'
                        : 'Schedules multi-core parallel chunk batches directly on Minecraft worker threads.'}
                  </div>
                </div>
              </div>

              {!estimate.chunkyInstalled && estimate.chunkySupported && !isRunning && (
                <button
                  type="button"
                  onClick={() => void handleInstallChunky()}
                  disabled={installingChunky}
                  className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  <Download size={13} strokeWidth={1.75} />
                  {installingChunky ? 'Installing...' : 'Install Chunky'}
                </button>
              )}
            </div>
          )}

          {/* Active Preload Progress Card */}
          {preloadStatus && (isRunning || preloadStatus.percent > 0) && (
            <div className="rounded-xl border border-[#f2c94c]/30 bg-[#f2c94c]/5 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-white">
                  {isRunning
                    ? preloadStatus.paused
                      ? 'Pre-loading paused'
                      : `Pre-loading ${preloadStatus.dimension === 'end' ? 'The End' : preloadStatus.dimension}...`
                    : preloadStatus.message}
                </span>
                <span className="tabular-nums font-mono font-semibold text-[#f2c94c]">
                  {preloadStatus.percent.toFixed(1)}%
                </span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-[#101113]">
                <div
                  className="h-full rounded-full bg-[#f2c94c] transition-[width] duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, preloadStatus.percent))}%` }}
                />
              </div>

              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div className="rounded-lg bg-[#101113] px-2.5 py-1.5">
                  <div className="text-zinc-500">Chunks</div>
                  <div className="tabular-nums font-mono text-zinc-200">
                    {preloadStatus.doneChunks.toLocaleString()} / {preloadStatus.totalChunks.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg bg-[#101113] px-2.5 py-1.5">
                  <div className="text-zinc-500">Speed</div>
                  <div className="tabular-nums font-mono text-emerald-400">
                    {preloadStatus.chunksPerSecond.toFixed(1)} ch/s
                  </div>
                </div>
                <div className="rounded-lg bg-[#101113] px-2.5 py-1.5">
                  <div className="text-zinc-500">Est. Remaining</div>
                  <div className="tabular-nums font-mono text-white">
                    {formatDuration(preloadStatus.etaSeconds)}
                  </div>
                </div>
              </div>

              {isRunning && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-zinc-300">
                    <ShieldBan size={13} className="text-amber-400" />
                    {preloadStatus.kickPlayers
                      ? `Join guard ON • ${preloadStatus.kickedCount} player join${preloadStatus.kickedCount === 1 ? '' : 's'} kicked`
                      : 'Join guard OFF'}
                  </div>

                  <div className="flex items-center gap-2">
                    {preloadStatus.paused ? (
                      <button
                        type="button"
                        onClick={() => void window.localcraft.resumePreload(server.id)}
                        className="flex items-center gap-1 rounded-lg bg-[#f2c94c] px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-[#f5d46b]"
                      >
                        <Play size={13} /> Resume
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void window.localcraft.pausePreload(server.id)}
                        className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#1b1c20] px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.08]"
                      >
                        <Pause size={13} /> Pause
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void window.localcraft.cancelPreload(server.id)}
                      className="flex items-center gap-1 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
                    >
                      <Square size={12} /> Stop
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Configuration Controls (shown when not actively running) */}
          {!isRunning && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs text-zinc-400">Dimension</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['overworld', 'nether', 'end'] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDimension(d)}
                        className={`rounded-lg border px-2 py-2 text-xs font-medium capitalize transition-colors ${
                          dimension === d
                            ? 'border-[#f2c94c]/60 bg-[#f2c94c]/10 text-white'
                            : 'border-white/[0.07] bg-[#101113] text-zinc-400 hover:text-white'
                        }`}
                      >
                        {d === 'end' ? 'The End' : d}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs text-zinc-400">Radius around spawn (blocks)</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={128}
                      max={10000}
                      step={100}
                      value={radiusBlocks}
                      onChange={(e) => setRadiusBlocks(Math.max(128, Math.min(10000, Number(e.target.value) || 500)))}
                      className="tabular-nums w-full rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-1.5 font-mono text-xs text-white focus:border-white/25 focus:outline-none"
                    />
                  </div>
                  <div className="mt-1.5 flex gap-1.5">
                    {[500, 1000, 2000, 3000].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRadiusBlocks(r)}
                        className={`rounded-md border px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                          radiusBlocks === r
                            ? 'border-[#f2c94c]/50 bg-[#f2c94c]/15 text-[#f2c94c]'
                            : 'border-white/[0.07] bg-[#101113] text-zinc-400 hover:text-white'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Pre-run Estimation Grid */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-xl border border-white/[0.07] bg-[#101113] p-3">
                  <div className="text-[11px] text-zinc-500">Total chunks</div>
                  <div className="mt-1 tabular-nums font-mono text-sm font-medium text-white">
                    {estimating ? '...' : estimate ? estimate.totalChunks.toLocaleString() : '-'}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#101113] p-3">
                  <div className="text-[11px] text-zinc-500">Already done</div>
                  <div className="mt-1 tabular-nums font-mono text-sm font-medium text-emerald-400">
                    {estimating ? '...' : estimate ? estimate.alreadyGenerated.toLocaleString() : '-'}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#101113] p-3">
                  <div className="flex items-center gap-1 text-[11px] text-zinc-500">
                    <HardDrive size={11} /> Est. disk
                  </div>
                  <div className="mt-1 tabular-nums font-mono text-sm font-medium text-white">
                    {estimating ? '...' : estimate ? `~${estimate.estimatedDiskMb} MB` : '-'}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#101113] p-3">
                  <div className="flex items-center gap-1 text-[11px] text-zinc-500">
                    <Timer size={11} /> Est. time
                  </div>
                  <div className="mt-1 tabular-nums font-mono text-sm font-medium text-[#f2c94c]">
                    {estimating ? '...' : estimate ? formatDuration(estimate.estimatedSeconds) : '-'}
                  </div>
                </div>
              </div>

              {/* Auto-kick players guard */}
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/[0.07] bg-[#101113] p-3.5 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={kickPlayers}
                  onChange={(e) => setKickPlayers(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#f2c94c]"
                />
                <div>
                  <div className="flex items-center gap-1.5 font-medium text-white">
                    <ShieldBan size={14} className="text-amber-400" />
                    Auto-kick players trying to join during pre-loading
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">
                    Kicks online players on start and immediately kicks anyone who joins while chunks are generating,
                    showing them live progress &amp; ETA so generation runs undisturbed.
                  </div>
                </div>
              </label>
            </>
          )}

          {notice && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
              {notice}
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-between border-t border-white/[0.06] pt-4">
            <div className="text-[11px] text-zinc-500">
              {estimate ? `Center: ${estimate.centerX}, ${estimate.centerZ}` : ''}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-white/[0.08] px-4 py-2 text-xs text-zinc-300 hover:bg-white/[0.05]"
              >
                {isRunning ? 'Run in background' : 'Close'}
              </button>

              {!isRunning && (
                serverStatus === 'offline' ? (
                  <button
                    type="button"
                    onClick={() => void onStartServer?.()}
                    className="flex items-center gap-1.5 rounded-lg bg-[#f2c94c] px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-[#f5d46b]"
                  >
                    <Play size={14} strokeWidth={2} /> Start server first
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleStart()}
                    disabled={busy || serverStatus === 'starting' || serverStatus === 'stopping'}
                    className="flex items-center gap-1.5 rounded-lg bg-[#f2c94c] px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-[#f5d46b] disabled:opacity-50"
                  >
                    <Zap size={14} strokeWidth={2} />
                    {busy ? 'Starting...' : 'Start all-core pre-load'}
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
