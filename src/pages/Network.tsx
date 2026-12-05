import React, { useCallback, useEffect, useState } from 'react';
import {
  Globe,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Share2,
  Save,
  Play,
  Square,
  ExternalLink,
  Download,
  ShieldCheck,
} from 'lucide-react';
import type { NetworkSettings, PlayitStatus, ServerProfile } from '../types/server';

interface Props {
  server: ServerProfile;
  network: NetworkSettings;
  onUpdateNetwork: (patch: Partial<NetworkSettings>) => Promise<void>;
}

export const Network: React.FC<Props> = ({ server, network, onUpdateNetwork }) => {
  const [form, setForm] = useState<NetworkSettings>(network);
  const [playit, setPlayit] = useState<PlayitStatus>({
    installed: false,
    running: false,
    state: 'stopped',
    claimUrl: null,
    detectedAddress: null,
    logs: [],
  });
  const [playitBusy, setPlayitBusy] = useState(false);
  const [playitError, setPlayitError] = useState<string | null>(null);
  const [ipInfo, setIpInfo] = useState<{ localIp: string; publicIp: string | null }>({
    localIp: '...',
    publicIp: null,
  });
  const [syncResult, setSyncResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [upnpResult, setUpnpResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [forwardingUpnp, setForwardingUpnp] = useState(false);
  const [portResult, setPortResult] = useState<{ open: boolean; message: string } | null>(null);
  const [checkingPort, setCheckingPort] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setForm(network);
  }, [network]);

  const refreshPlayit = useCallback(async () => {
    const st = await window.localcraft.getPlayitStatus();
    setPlayit(st);
    if (st.detectedAddress && !form.playitAddress) {
      setForm((prev) => ({ ...prev, playitAddress: st.detectedAddress ?? '' }));
    }
  }, [form.playitAddress]);

  useEffect(() => {
    void window.localcraft.getNetworkInfo().then(setIpInfo);
    void refreshPlayit();
    const timer = setInterval(() => void refreshPlayit(), 2500);
    return () => clearInterval(timer);
  }, [refreshPlayit]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateNetwork(form);
    if (form.connectionMode === 'duckdns') {
      if (form.autoPortForwardUpnp) {
        setForwardingUpnp(true);
        try {
          const upnp = await window.localcraft.upnpForwardPort(server.port);
          setUpnpResult(upnp);
        } finally {
          setForwardingUpnp(false);
        }
      }
      if (form.duckDnsDomain && form.duckDnsToken) {
        const res = await window.localcraft.syncDuckDns();
        setSyncResult(res);
      } else {
        setSavedNotice(true);
        setTimeout(() => setSavedNotice(false), 2500);
      }
    } else {
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    }
  };

  const handleUpnpForward = async (port: number) => {
    setForwardingUpnp(true);
    try {
      const res = await window.localcraft.upnpForwardPort(port);
      setUpnpResult(res);
    } finally {
      setForwardingUpnp(false);
    }
  };

  const handleStartPlayit = async () => {
    setPlayitBusy(true);
    setPlayitError(null);
    try {
      const st = await window.localcraft.startPlayit();
      setPlayit(st);
    } catch (err) {
      setPlayitError(String(err));
    } finally {
      setPlayitBusy(false);
    }
  };

  const handleStopPlayit = async () => {
    await window.localcraft.stopPlayit();
    await refreshPlayit();
  };

  const handleDownloadPlayit = async () => {
    setPlayitBusy(true);
    setPlayitError(null);
    try {
      await window.localcraft.downloadPlayit();
      await refreshPlayit();
    } catch (err) {
      setPlayitError(String(err));
    } finally {
      setPlayitBusy(false);
    }
  };

  const handleCheckPort = async (port: number) => {
    setCheckingPort(true);
    try {
      const res = await window.localcraft.checkPort(port);
      setPortResult(res);
    } finally {
      setCheckingPort(false);
    }
  };

  const cleanDomain = form.duckDnsDomain.trim().replace(/\.duckdns\.org$/i, '');

  return (
    <div className="space-y-5">
      {/* Connection Mode Switcher */}
      <div className="surface-card rounded-2xl p-5">
        <div className="mb-3 text-xs font-medium text-zinc-400">Connection method</div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <button
            type="button"
            onClick={() => {
              const next = { ...form, connectionMode: 'playit' as const };
              setForm(next);
              void onUpdateNetwork({ connectionMode: 'playit' });
            }}
            className={`rounded-xl border p-4 text-left transition-colors ${
              form.connectionMode === 'playit'
                ? 'border-[#f2c94c]/60 bg-[#f2c94c]/10 text-white'
                : 'border-white/[0.07] bg-[#101113] text-zinc-400 hover:border-white/20'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-white">playit.gg tunnel</span>
              <span className="text-[11px] text-emerald-400">No port forwarding</span>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Gives you an unchanging address (like <code>name.gl.joinmc.link</code>) without touching router settings.
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              const next = { ...form, connectionMode: 'duckdns' as const };
              setForm(next);
              void onUpdateNetwork({ connectionMode: 'duckdns' });
            }}
            className={`rounded-xl border p-4 text-left transition-colors ${
              form.connectionMode === 'duckdns'
                ? 'border-[#f2c94c]/60 bg-[#f2c94c]/10 text-white'
                : 'border-white/[0.07] bg-[#101113] text-zinc-400 hover:border-white/20'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-white">DuckDNS + port forward</span>
              <span className="text-[11px] text-zinc-500">Direct IP</span>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Uses your router&apos;s port {server.port} and keeps <code>yourname.duckdns.org</code> synced to your IP.
            </p>
          </button>
        </div>
      </div>

      {/* Playit.gg Panel */}
      {form.connectionMode === 'playit' && (
        <div className="surface-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-base font-medium text-white">
                <ShieldCheck size={18} strokeWidth={1.5} className="text-emerald-400" />
                playit.gg agent
                <span
                  className={`ml-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                    playit.state === 'connected'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : playit.state === 'needs_claim'
                        ? 'bg-amber-500/15 text-amber-300'
                        : playit.running
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-white/[0.06] text-zinc-400'
                  }`}
                >
                  {playit.state === 'needs_claim'
                    ? 'Needs claim'
                    : playit.state === 'connected'
                      ? 'Connected'
                      : playit.running
                        ? 'Starting'
                        : 'Stopped'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                {playit.installed
                  ? 'Agent installed and managed by LocalCraft.'
                  : 'Click Start tunnel or Download agent to install the official Windows x64 playit.exe.'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              {!playit.installed && (
                <button
                  type="button"
                  onClick={() => void handleDownloadPlayit()}
                  disabled={playitBusy}
                  className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1b1c20] px-3 py-2 text-xs text-zinc-200 hover:bg-white/[0.07] disabled:opacity-50"
                >
                  <Download size={14} strokeWidth={1.5} /> Download agent
                </button>
              )}
              <button
                type="button"
                onClick={() => void window.localcraft.openExternalUrl('https://playit.gg/account/tunnels')}
                className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1b1c20] px-3 py-2 text-xs text-zinc-200 hover:bg-white/[0.07]"
              >
                <ExternalLink size={14} strokeWidth={1.5} /> Tunnels dashboard
              </button>
              {!playit.running ? (
                <button
                  type="button"
                  onClick={() => void handleStartPlayit()}
                  disabled={playitBusy}
                  className="flex items-center gap-1.5 rounded-lg bg-[#f2c94c] px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-[#f5d46b] disabled:opacity-50"
                >
                  <Play size={14} strokeWidth={2} /> {playitBusy ? 'Starting...' : 'Start tunnel'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStopPlayit()}
                  className="flex items-center gap-1.5 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400"
                >
                  <Square size={13} strokeWidth={2} /> Stop tunnel
                </button>
              )}
            </div>
          </div>

          {playitError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {playitError}
            </div>
          )}

          {playit.claimUrl && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
              <div>
                <div className="text-xs font-medium text-amber-200">Link this PC to your playit.gg account</div>
                <div className="mt-0.5 font-mono text-xs text-amber-300/90">{playit.claimUrl}</div>
              </div>
              <button
                type="button"
                onClick={() => void window.localcraft.openExternalUrl(playit.claimUrl!)}
                className="flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-300"
              >
                <ExternalLink size={14} strokeWidth={1.75} /> Claim in browser
              </button>
            </div>
          )}

          {/* Live Playit Output */}
          {playit.logs.length > 0 && (
            <div className="max-h-36 overflow-y-auto rounded-xl border border-white/[0.06] bg-[#101113] p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
              {playit.logs.slice(-15).map((line, idx) => (
                <div key={idx}>{line}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Form: Playit Addresses or DuckDNS + Web Map */}
      <form onSubmit={handleSave} className="surface-card rounded-2xl p-5 space-y-4">
        {form.connectionMode === 'playit' ? (
          <div className="space-y-4">
            <div className="text-sm font-medium text-white">Your playit.gg tunnel addresses</div>
            <p className="text-xs text-zinc-400">
              In your playit.gg dashboard, create a <strong>Minecraft Java</strong> tunnel pointing to local port{' '}
              <code>{server.port}</code>, then paste your static address below so Dashboard shows it automatically.
            </p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">Minecraft server address</label>
                <input
                  type="text"
                  value={form.playitAddress}
                  onChange={(e) => setForm({ ...form, playitAddress: e.target.value })}
                  placeholder="my-server.gl.joinmc.link"
                  className="w-full rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-2 font-mono text-xs text-white focus:border-white/25 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">
                  Optional Web Map tunnel address (TCP port {form.webMapPort})
                </label>
                <input
                  type="text"
                  value={form.playitMapAddress}
                  onChange={(e) => setForm({ ...form, playitMapAddress: e.target.value })}
                  placeholder="map-link.gl.at.ply.gg:12345"
                  className="w-full rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-2 font-mono text-xs text-white focus:border-white/25 focus:outline-none"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={form.autoStartPlayit}
                onChange={(e) => setForm({ ...form, autoStartPlayit: e.target.checked })}
                className="h-4 w-4 accent-[#f2c94c]"
              />
              Automatically start playit.gg tunnel whenever a server starts
            </label>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="rounded-xl border border-white/[0.06] bg-[#101113] p-3.5">
                <div className="text-xs text-zinc-400">Local PC IP</div>
                <div className="mt-1 font-mono text-sm font-medium text-white">{ipInfo.localIp}</div>
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-[#101113] p-3.5">
                <div className="text-xs text-zinc-400">Public IP</div>
                <div className="mt-1 font-mono text-sm font-medium text-white">{ipInfo.publicIp ?? 'Detecting...'}</div>
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-[#101113] p-3.5">
                <div className="text-xs text-zinc-400">Friend address</div>
                <div className="mt-1 truncate font-mono text-sm font-medium text-emerald-400">
                  {cleanDomain ? `${cleanDomain}.duckdns.org:${server.port}` : 'Not configured'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                <Globe size={16} strokeWidth={1.5} className="text-emerald-400" /> DuckDNS settings
              </div>
              <button
                type="button"
                onClick={() => void window.localcraft.openExternalUrl('https://www.duckdns.org/')}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
              >
                <ExternalLink size={13} strokeWidth={1.75} /> Get free domain on duckdns.org
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              Sign in on <code>duckdns.org</code>, create a free subdomain, paste your subdomain &amp; token below, and click Save — LocalCraft will auto-forward port {server.port} via UPnP and keep your IP synced automatically.
            </p>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">DuckDNS subdomain</label>
                <div className="flex items-center">
                  <input
                    type="text"
                    value={form.duckDnsDomain}
                    onChange={(e) => setForm({ ...form, duckDnsDomain: e.target.value })}
                    placeholder="myfriendsmp"
                    className="w-full rounded-l-lg border border-white/[0.08] bg-[#101113] px-3 py-2 text-xs text-white focus:border-white/25 focus:outline-none"
                  />
                  <span className="rounded-r-lg border border-l-0 border-white/[0.08] bg-[#1b1c20] px-3 py-2 text-xs text-zinc-400">
                    .duckdns.org
                  </span>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">DuckDNS token</label>
                <input
                  type="password"
                  value={form.duckDnsToken}
                  onChange={(e) => setForm({ ...form, duckDnsToken: e.target.value })}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  className="w-full rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-2 text-xs text-white focus:border-white/25 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={form.autoPortForwardUpnp ?? true}
                  onChange={(e) => setForm({ ...form, autoPortForwardUpnp: e.target.checked })}
                  className="h-4 w-4 accent-emerald-500"
                />
                Automatically forward port {server.port} on my router (UPnP) when server starts
              </label>
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={form.autoUpdateDuckDns}
                  onChange={(e) => setForm({ ...form, autoUpdateDuckDns: e.target.checked })}
                  className="h-4 w-4 accent-emerald-500"
                />
                Automatically sync DuckDNS on server start and every 15 minutes (keeps your domain fixed even if your IP changes)
              </label>
            </div>
          </div>
        )}

        {/* Shareable Web Map Settings */}
        <div className="border-t border-white/[0.06] pt-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium text-white">
            <Share2 size={15} strokeWidth={1.5} className="text-sky-400" /> Shareable live web map
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={form.webMapEnabled}
                onChange={(e) => setForm({ ...form, webMapEnabled: e.target.checked })}
                className="h-4 w-4 accent-sky-500"
              />
              Enable web map server
            </label>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Web map port</label>
              <input
                type="number"
                value={form.webMapPort}
                onChange={(e) => setForm({ ...form, webMapPort: Number(e.target.value) })}
                className="w-full rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Optional access PIN</label>
              <input
                type="text"
                value={form.webMapPin}
                onChange={(e) => setForm({ ...form, webMapPin: e.target.value })}
                placeholder="Blank for public"
                className="w-full rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-1.5 text-xs text-white"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            {form.connectionMode === 'duckdns' && (
              <>
                <button
                  type="button"
                  onClick={() => void handleUpnpForward(server.port)}
                  disabled={forwardingUpnp}
                  className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  <ShieldCheck size={14} strokeWidth={1.5} />
                  {forwardingUpnp ? 'Forwarding...' : `Auto-forward port ${server.port} (UPnP)`}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCheckPort(server.port)}
                  disabled={checkingPort}
                  className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-2 text-xs text-zinc-200 hover:border-white/25"
                >
                  <RefreshCw size={14} strokeWidth={1.5} className={checkingPort ? 'animate-spin' : ''} />
                  Test port {server.port}
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-3">
            {savedNotice && <span className="text-xs text-emerald-400">Saved</span>}
            <button
              type="submit"
              className="flex items-center gap-1.5 rounded-lg bg-[#f2c94c] px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-[#f5d46b]"
            >
              <Save size={14} strokeWidth={1.75} /> Save network settings
            </button>
          </div>
        </div>

        {upnpResult && (
          <div className={`flex items-center gap-2 text-xs ${upnpResult.ok ? 'text-emerald-400' : 'text-amber-300'}`}>
            {upnpResult.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
            {upnpResult.message}
          </div>
        )}
        {syncResult && (
          <div className={`flex items-center gap-2 text-xs ${syncResult.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
            {syncResult.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
            {syncResult.message}
          </div>
        )}
        {portResult && (
          <div className={`flex items-center gap-2 text-xs ${portResult.open ? 'text-emerald-400' : 'text-amber-300'}`}>
            {portResult.open ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
            {portResult.message}
          </div>
        )}
      </form>
    </div>
  );
};
