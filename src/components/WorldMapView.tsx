import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Share2, Check, Grid3X3, Compass, Layers, Lock } from 'lucide-react';
import type { ChunkPreloadStatus, MapSnapshot, NetworkSettings, ServerProfile } from '../types/server';

interface Props {
  server: ServerProfile;
  network: NetworkSettings;
  preloadStatus?: ChunkPreloadStatus | null;
  onUpdateNetwork: (patch: Partial<NetworkSettings>) => Promise<void>;
  onOpenPreload?: () => void;
}

export const WorldMapView: React.FC<Props> = ({
  server,
  network,
  preloadStatus,
  onUpdateNetwork,
  onOpenPreload,
}) => {
  const [dimension, setDimension] = useState<'overworld' | 'nether' | 'end'>('overworld');
  const [snapshot, setSnapshot] = useState<MapSnapshot | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [coords, setCoords] = useState({ x: 0, z: 0 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({ x: 0, z: 0, zoom: 1.5 });
  const centeredOnceRef = useRef(false);
  const inFlightRef = useRef(false);
  const drawRef = useRef<() => void>(() => {});
  const tileImagesRef = useRef(new Map<string, HTMLImageElement>());
  const dragRef = useRef({ active: false, lx: 0, ly: 0 });

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    if (canvas.width !== rect.width || canvas.height !== rect.height) {
      canvas.width = rect.width;
      canvas.height = rect.height;
    }

    ctx.fillStyle = '#0d0e10';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (!snapshot) return;
    const { x: camX, z: camZ, zoom } = camRef.current;

    ctx.save();
    ctx.translate(canvas.width / 2 + camX, canvas.height / 2 + camZ);
    ctx.scale(zoom, zoom);
    ctx.imageSmoothingEnabled = false;

    for (const r of snapshot.regions) {
      const key = `${dimension}:${r.rx}:${r.rz}:${r.mtime}`;
      const img = tileImagesRef.current.get(key);
      if (img && img.complete) {
        ctx.drawImage(img, r.rx * 512, r.rz * 512);
      }

      if (showGrid && zoom >= 0.4) {
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 1 / zoom;
        for (let i = 0; i < 32; i++) {
          const offset = i * 16;
          ctx.beginPath();
          ctx.moveTo(r.rx * 512 + offset, r.rz * 512);
          ctx.lineTo(r.rx * 512 + offset, r.rz * 512 + 512);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(r.rx * 512, r.rz * 512 + offset);
          ctx.lineTo(r.rx * 512 + 512, r.rz * 512 + offset);
          ctx.stroke();
        }
      }
    }

    ctx.strokeStyle = '#f2c94c';
    ctx.lineWidth = 2 / zoom;
    ctx.beginPath();
    ctx.arc(snapshot.spawn.x, snapshot.spawn.z, 7 / zoom, 0, Math.PI * 2);
    ctx.stroke();

    for (const p of snapshot.players) {
      ctx.fillStyle = p.online ? '#10b981' : '#64748b';
      ctx.beginPath();
      ctx.arc(p.x, p.z, 6 / zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#101113';
      ctx.lineWidth = 2 / zoom;
      ctx.stroke();

      ctx.font = `500 ${Math.max(10, 12 / zoom)}px sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(p.name, p.x + 8 / zoom, p.z + 4 / zoom);
    }

    ctx.restore();
  }, [dimension, showGrid, snapshot]);

  drawRef.current = draw;

  const fetchSnapshot = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    try {
      const data = await window.localcraft.getMapSnapshot(server.id, dimension);
      for (const r of data.regions) {
        const key = `${dimension}:${r.rx}:${r.rz}:${r.mtime}`;
        if (!tileImagesRef.current.has(key)) {
          const img = new Image();
          img.onload = () => drawRef.current();
          img.src = `data:image/png;base64,${r.pngBase64}`;
          tileImagesRef.current.set(key, img);
        }
      }
      if (!centeredOnceRef.current && (data.players.length > 0 || data.regions.length > 0)) {
        centeredOnceRef.current = true;
        const focus = data.players.find((p) => p.online) ?? data.players[0] ?? data.spawn;
        camRef.current = { x: -focus.x * camRef.current.zoom, z: -focus.z * camRef.current.zoom, zoom: camRef.current.zoom };
      }
      setSnapshot(data);
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [server.id, dimension]);

  useEffect(() => {
    centeredOnceRef.current = false;
    void fetchSnapshot();
    const timer = setInterval(() => void fetchSnapshot(), 3500);
    return () => clearInterval(timer);
  }, [fetchSnapshot]);

  useEffect(() => {
    draw();
  }, [draw]);

  const cleanDomain = network.duckDnsDomain.trim().replace(/\.duckdns\.org$/i, '');
  const shareUrl =
    network.connectionMode === 'playit' && network.playitMapAddress.trim()
      ? network.playitMapAddress.trim().startsWith('http')
        ? `${network.playitMapAddress.trim().replace(/\/$/, '')}/map/${server.id}`
        : `http://${network.playitMapAddress.trim()}/map/${server.id}`
      : cleanDomain
        ? `http://${cleanDomain}.duckdns.org:${network.webMapPort}/map/${server.id}`
        : `http://localhost:${network.webMapPort}/map/${server.id}`;

  const handleCopyLink = async () => {
    if (!network.webMapEnabled) {
      await onUpdateNetwork({ webMapEnabled: true });
    }
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
        <div className="flex items-center gap-2">
          {(['overworld', 'nether', 'end'] as const).map((d) => {
            const isLocked =
              (d === 'nether' && server.dimensionLocks?.nether.locked) ||
              (d === 'end' && server.dimensionLocks?.end.locked);
            return (
              <button
                key={d}
                onClick={() => setDimension(d)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                  dimension === d ? 'bg-white/[0.1] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {isLocked && <Lock size={11} className="text-amber-400" />}
                {d === 'end' ? 'The End' : d}
              </button>
            );
          })}
          <button
            onClick={() => setShowGrid((g) => !g)}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
              showGrid
                ? 'border-white/20 bg-white/[0.06] text-white'
                : 'border-white/[0.07] text-zinc-400 hover:text-white'
            }`}
          >
            <Grid3X3 size={14} strokeWidth={1.5} /> Chunks
          </button>
          <button
            onClick={() => {
              const focus = snapshot?.players.find((p) => p.online) ?? snapshot?.players[0] ?? snapshot?.spawn ?? { x: 0, z: 0 };
              camRef.current = { x: -focus.x * 1.5, z: -focus.z * 1.5, zoom: 1.5 };
              draw();
            }}
            className="flex items-center gap-1.5 rounded-lg border border-white/[0.07] px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white"
          >
            <Compass size={14} strokeWidth={1.5} /> Center
          </button>
          {onOpenPreload && (
            <button
              onClick={onOpenPreload}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                preloadStatus?.running
                  ? 'border-[#f2c94c]/50 bg-[#f2c94c]/15 text-[#f2c94c]'
                  : 'border-white/[0.08] bg-[#1b1c20] text-zinc-200 hover:border-white/20 hover:text-white'
              }`}
            >
              <Layers size={14} strokeWidth={1.5} />
              {preloadStatus?.running ? `Pre-loading ${preloadStatus.percent.toFixed(0)}%` : 'Pre-load chunks'}
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="tabular-nums font-mono text-xs text-zinc-400">
            X {coords.x}, Z {coords.z} • Chunk {Math.floor(coords.x / 16)}, {Math.floor(coords.z / 16)}
          </span>
          <button
            onClick={() => void fetchSnapshot()}
            className="rounded-lg border border-white/[0.07] p-1.5 text-zinc-300 hover:text-white"
            title="Refresh map"
          >
            <RefreshCw size={14} strokeWidth={1.5} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={() => void handleCopyLink()}
            className="flex items-center gap-1.5 rounded-lg bg-[#f2c94c] px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-[#f5d46b]"
          >
            {copied ? <Check size={14} strokeWidth={1.75} /> : <Share2 size={14} strokeWidth={1.75} />}
            {copied ? 'Copied' : network.webMapEnabled ? 'Copy map link' : 'Enable & copy link'}
          </button>
        </div>
      </div>

      <div className="relative flex-1 overflow-hidden rounded-2xl border border-white/[0.07] bg-[#0d0e10]">
        <canvas
          ref={canvasRef}
          className="h-full w-full cursor-grab active:cursor-grabbing"
          onMouseDown={(e) => {
            dragRef.current = { active: true, lx: e.clientX, ly: e.clientY };
          }}
          onMouseUp={() => {
            dragRef.current.active = false;
          }}
          onMouseLeave={() => {
            dragRef.current.active = false;
          }}
          onMouseMove={(e) => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            if (dragRef.current.active) {
              camRef.current.x += e.clientX - dragRef.current.lx;
              camRef.current.z += e.clientY - dragRef.current.ly;
              dragRef.current.lx = e.clientX;
              dragRef.current.ly = e.clientY;
              draw();
            }
            const rect = canvas.getBoundingClientRect();
            const wx = Math.round((e.clientX - rect.left - canvas.width / 2 - camRef.current.x) / camRef.current.zoom);
            const wz = Math.round((e.clientY - rect.top - canvas.height / 2 - camRef.current.z) / camRef.current.zoom);
            setCoords({ x: wx, z: wz });
          }}
          onWheel={(e) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.15 : 0.87;
            camRef.current.zoom = Math.max(0.15, Math.min(8, camRef.current.zoom * factor));
            draw();
          }}
        />
        {snapshot && snapshot.regions.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-zinc-500">
            No generated chunks found for {dimension}. Start the server and explore the world.
          </div>
        )}
      </div>
    </div>
  );
};
