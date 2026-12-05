import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Terminal,
  Map as MapIcon,
  Users,
  Puzzle,
  Archive,
  Globe,
  Settings as SettingsIcon,
  Plus,
  Server,
  Search,
  Bell,
  Trash2,
} from 'lucide-react';
import type {
  AppConfig,
  ChunkPreloadStatus,
  NetworkSettings,
  ServerProfile,
  ServerTelemetry,
  SystemTelemetry,
} from './types/server';
import { CreateServerModal } from './components/CreateServerModal';
import { DeleteServerModal } from './components/DeleteServerModal';
import { ChunkPreloadModal } from './components/ChunkPreloadModal';
import { WorldMapView } from './components/WorldMapView';
import { Dashboard } from './pages/Dashboard';
import { Console } from './pages/Console';
import { Players } from './pages/Players';
import { Settings } from './pages/Settings';
import { Addons } from './pages/Addons';
import { Backups } from './pages/Backups';
import { Network } from './pages/Network';

type NavTab = 'dashboard' | 'console' | 'map' | 'players' | 'addons' | 'backups' | 'network' | 'settings';

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: 'Dashboard',
  console: 'Console',
  map: 'World map',
  players: 'Players & inventory',
  addons: 'Plugins & mods',
  backups: 'Backups',
  network: 'Network & IP',
  settings: 'Settings',
};

export function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [tab, setTab] = useState<NavTab>('dashboard');
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ServerProfile | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);
  const [preloadOpen, setPreloadOpen] = useState(false);
  const [preloadMap, setPreloadMap] = useState<Record<string, ChunkPreloadStatus>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [telemetryMap, setTelemetryMap] = useState<Record<string, ServerTelemetry>>({});
  const [telemetryHistory, setTelemetryHistory] = useState<Record<string, Array<{ cpu: number; ram: number }>>>({});
  const [systemTelemetry, setSystemTelemetry] = useState<SystemTelemetry | null>(null);

  const refreshConfig = useCallback(async () => {
    const cfg = await window.localcraft.getConfig();
    setConfig(cfg);
  }, []);

  useEffect(() => {
    void refreshConfig();
    const unsubConfig = window.localcraft.onConfigUpdated(() => {
      void refreshConfig();
    });
    const unsubPreload = window.localcraft.onPreloadStatus((st) => {
      setPreloadMap((prev) => ({ ...prev, [st.serverId]: st }));
    });
    return () => {
      unsubConfig();
      unsubPreload();
    };
  }, [refreshConfig]);

  useEffect(() => {
    const poll = () => {
      void window.localcraft
        .getAllTelemetry()
        .then((res) => {
          setTelemetryMap(res.servers);
          setSystemTelemetry(res.system);
          setTelemetryHistory((prev) => {
            const next = { ...prev };
            for (const [id, tel] of Object.entries(res.servers)) {
              const arr = next[id] ?? [];
              const ramPct = tel.ramMaxMb > 0 ? Math.min(100, (tel.ramUsedMb / tel.ramMaxMb) * 100) : 0;
              next[id] = [...arr.slice(-23), { cpu: tel.cpuPercent, ram: Math.round(ramPct * 10) / 10 }];
            }
            return next;
          });
        })
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 2000);
    return () => clearInterval(timer);
  }, []);

  const activeServer = config?.servers.find((s) => s.id === config.activeServerId) ?? config?.servers[0] ?? null;

  useEffect(() => {
    if (!activeServer) return;
    void window.localcraft.getPreloadStatus(activeServer.id).then((st) => {
      if (st) {
        setPreloadMap((prev) => ({ ...prev, [activeServer.id]: st }));
      }
    });
  }, [activeServer?.id]);

  const handleSelectServer = async (id: string) => {
    await window.localcraft.setActiveServer(id);
    await refreshConfig();
  };

  const handleUpdateNetwork = async (patch: Partial<NetworkSettings>) => {
    await window.localcraft.updateNetwork(patch);
    await refreshConfig();
  };

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={16} strokeWidth={1.5} /> },
    { id: 'console', label: 'Console', icon: <Terminal size={16} strokeWidth={1.5} /> },
    { id: 'map', label: 'World map', icon: <MapIcon size={16} strokeWidth={1.5} /> },
    { id: 'players', label: 'Players', icon: <Users size={16} strokeWidth={1.5} /> },
    { id: 'addons', label: 'Plugins & mods', icon: <Puzzle size={16} strokeWidth={1.5} /> },
    { id: 'backups', label: 'Backups', icon: <Archive size={16} strokeWidth={1.5} /> },
    { id: 'network', label: 'Network & IP', icon: <Globe size={16} strokeWidth={1.5} /> },
    { id: 'settings', label: 'Settings', icon: <SettingsIcon size={16} strokeWidth={1.5} /> },
  ];

  const activeStatus = activeServer ? telemetryMap[activeServer.id]?.status ?? 'offline' : 'offline';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#101113] text-zinc-100">
      {/* Left Sidebar (240px, matching reference rhythm) */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-white/[0.06] bg-[#131417] p-4">
        {/* Brand */}
        <div className="mb-6 flex items-center justify-between px-2">
          <div className="flex items-center gap-2.5">
            <Server size={18} strokeWidth={1.5} className="text-zinc-200" />
            <span className="text-[15px] font-medium tracking-tight text-white">LocalCraft</span>
          </div>
          <button
            onClick={() => setCreateOpen(true)}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1b1c20] text-zinc-300 transition-colors hover:border-white/20 hover:text-white"
            title="New server"
          >
            <Plus size={14} strokeWidth={1.5} />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1">
          {navItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                disabled={!activeServer}
                className={`flex h-9 w-full items-center gap-3 rounded-lg px-3 text-[13px] font-normal transition-colors ${
                  active
                    ? 'nav-item-active font-medium text-white'
                    : 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-200 disabled:opacity-40'
                }`}
              >
                <span className={active ? 'text-amber-300' : 'text-zinc-500'}>{item.icon}</span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Multi-Server Switcher */}
        <div className="mt-4 border-t border-white/[0.06] pt-4">
          <div className="mb-2 flex items-center justify-between px-2 text-xs text-zinc-500">
            <span>Servers</span>
            <span className="tabular-nums font-mono">{config?.servers.length ?? 0}</span>
          </div>
          <div className="max-h-36 space-y-1 overflow-y-auto">
            {config?.servers.map((srv) => {
              const st = telemetryMap[srv.id]?.status ?? 'offline';
              const isSelected = srv.id === activeServer?.id;
              return (
                <div
                  key={srv.id}
                  className={`group flex h-8 w-full items-center justify-between rounded-lg px-2 text-xs transition-colors ${
                    isSelected
                      ? 'bg-white/[0.06] text-white'
                      : 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleSelectServer(srv.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        st === 'online'
                          ? 'bg-emerald-400'
                          : st === 'paused'
                            ? 'bg-sky-400'
                            : st === 'starting'
                              ? 'bg-amber-400'
                              : 'bg-zinc-600'
                      }`}
                    />
                    <span className="truncate">{srv.name}</span>
                  </button>
                  <div className="ml-1 flex shrink-0 items-center gap-1">
                    <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                      :{srv.port}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteTarget(srv);
                      }}
                      title={`Delete ${srv.name}`}
                      className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 opacity-50 transition-opacity hover:bg-rose-500/15 hover:text-rose-400 hover:opacity-100 group-hover:opacity-100"
                    >
                      <Trash2 size={12} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bottom Host Memory Card (matching reference bottom card proportions) */}
        {systemTelemetry && (
          <div className="mt-4 rounded-xl border border-white/[0.07] bg-[#16171a] p-3.5">
            <div className="text-xs font-medium text-zinc-200">Host memory</div>
            <div className="mt-1 flex items-baseline justify-between font-mono text-xs tabular-nums text-zinc-400">
              <span>{(systemTelemetry.usedRamMb / 1024).toFixed(1)} GB used</span>
              <span>{(systemTelemetry.totalRamMb / 1024).toFixed(0)} GB</span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-emerald-500 transition-[width] duration-300"
                style={{ width: `${Math.min(100, (systemTelemetry.usedRamMb / systemTelemetry.totalRamMb) * 100)}%` }}
              />
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Top Header Bar (matching reference) */}
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#101113] px-7">
          <h1 className="text-xl font-medium text-white">{TAB_TITLES[tab]}</h1>

          <div className="flex items-center gap-3">
            <div className="relative">
              <Search size={14} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search"
                className="h-9 w-60 rounded-lg border border-white/[0.07] bg-[#16171a] pl-9 pr-3 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-white/20 focus:outline-none"
              />
            </div>

            <button
              onClick={() => setTab('network')}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.07] bg-[#16171a] text-zinc-400 transition-colors hover:text-white"
              title="Network & DuckDNS"
            >
              <Bell size={15} strokeWidth={1.5} />
            </button>

            {activeServer && (
              <div className="flex items-center gap-2.5 pl-1">
                <div className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-[#1c1e22] text-xs font-medium text-zinc-200">
                  {activeServer.engine.slice(0, 2).toUpperCase()}
                </div>
                <div className="leading-tight">
                  <div className="text-xs font-medium text-white">{activeServer.name}</div>
                  <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        activeStatus === 'online'
                          ? 'bg-emerald-400'
                          : activeStatus === 'paused'
                            ? 'bg-sky-400'
                            : activeStatus === 'starting'
                              ? 'bg-amber-400'
                              : 'bg-zinc-500'
                      }`}
                    />
                    <span className="capitalize">{activeStatus}</span>
                    <span>•</span>
                    <span>{activeServer.crackedMode ? 'Cracked' : 'Premium'}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 overflow-y-auto p-6">
          {deleteNotice && (
            <div className="mb-4 flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              <span>{deleteNotice}</span>
              <button onClick={() => setDeleteNotice(null)} className="ml-3 text-amber-300 hover:text-white">
                Dismiss
              </button>
            </div>
          )}
          {!activeServer || !config ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <Server size={40} strokeWidth={1.5} className="mb-4 text-zinc-400" />
              <h2 className="text-lg font-medium text-white">No server configured</h2>
              <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-zinc-400">
                Create a Vanilla, Paper, or Forge server to manage worlds, live maps, and player inventories locally.
              </p>
              <button
                onClick={() => setCreateOpen(true)}
                className="mt-5 flex items-center gap-2 rounded-lg bg-[#f2c94c] px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-[#f5d46b]"
              >
                <Plus size={15} strokeWidth={2} /> Create server
              </button>
            </div>
          ) : (
            <div className="h-full">
              {tab === 'dashboard' && (
                <Dashboard
                  server={activeServer}
                  telemetry={telemetryMap[activeServer.id]}
                  history={telemetryHistory[activeServer.id] ?? []}
                  network={config.network}
                  preloadStatus={preloadMap[activeServer.id] ?? null}
                  onRefreshConfig={refreshConfig}
                  onNavigate={setTab}
                  onOpenPreload={() => setPreloadOpen(true)}
                />
              )}
              {tab === 'console' && <Console server={activeServer} />}
              {tab === 'map' && (
                <WorldMapView
                  server={activeServer}
                  network={config.network}
                  preloadStatus={preloadMap[activeServer.id] ?? null}
                  onUpdateNetwork={handleUpdateNetwork}
                  onOpenPreload={() => setPreloadOpen(true)}
                />
              )}
              {tab === 'players' && <Players server={activeServer} />}
              {tab === 'addons' && <Addons server={activeServer} />}
              {tab === 'backups' && (
                <Backups
                  server={activeServer}
                  schedules={config.schedules}
                  onRefreshConfig={refreshConfig}
                />
              )}
              {tab === 'network' && (
                <Network
                  server={activeServer}
                  network={config.network}
                  onUpdateNetwork={handleUpdateNetwork}
                />
              )}
              {tab === 'settings' && (
                <Settings
                  server={activeServer}
                  onRefreshConfig={refreshConfig}
                  onRequestDelete={(srv) => setDeleteTarget(srv)}
                />
              )}
            </div>
          )}
        </main>
      </div>

      <CreateServerModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void refreshConfig()}
      />

      <DeleteServerModal
        server={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={async (warning) => {
          if (warning) setDeleteNotice(warning);
          await refreshConfig();
        }}
      />

      {activeServer && (
        <ChunkPreloadModal
          open={preloadOpen}
          server={activeServer}
          serverStatus={activeStatus}
          preloadStatus={preloadMap[activeServer.id] ?? null}
          onClose={() => setPreloadOpen(false)}
          onStartServer={async () => {
            await window.localcraft.startServer(activeServer.id);
          }}
        />
      )}
    </div>
  );
}

export default App;
