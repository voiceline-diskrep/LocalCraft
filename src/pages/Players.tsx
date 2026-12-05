import React, { useCallback, useEffect, useState } from 'react';
import { UserPlus, Backpack, RefreshCw, Shield, Ban, CheckCircle2 } from 'lucide-react';
import type { PlayerDetail, ServerProfile } from '../types/server';
import { MinecraftInventoryModal } from '../components/MinecraftInventoryModal';

interface Props {
  server: ServerProfile;
}

export const Players: React.FC<Props> = ({ server }) => {
  const [players, setPlayers] = useState<PlayerDetail[]>([]);
  const [filter, setFilter] = useState<'all' | 'online' | 'whitelisted' | 'banned' | 'ops'>('all');
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [whitelistName, setWhitelistName] = useState('');
  const [loading, setLoading] = useState(false);

  const selected = selectedName ? players.find((p) => p.name === selectedName) ?? null : null;

  const loadPlayers = useCallback(async () => {
    setLoading(true);
    try {
      const list = await window.localcraft.getPlayers(server.id);
      setPlayers(list);
    } finally {
      setLoading(false);
    }
  }, [server.id]);

  useEffect(() => {
    void loadPlayers();
    const timer = setInterval(() => void loadPlayers(), selectedName ? 2000 : 5000);
    return () => clearInterval(timer);
  }, [loadPlayers, selectedName]);

  const filtered = players.filter((p) => {
    if (filter === 'online') return p.online;
    if (filter === 'whitelisted') return p.whitelisted;
    if (filter === 'banned') return p.banned;
    if (filter === 'ops') return p.op;
    return true;
  });

  const handleWhitelistAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whitelistName.trim()) return;
    await window.localcraft
      .playerAction(server.id, { type: 'whitelist_add', player: whitelistName.trim() })
      .catch(() => {});
    setWhitelistName('');
    void loadPlayers();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#2b3340] bg-[#161b22] p-4">
        <div className="flex flex-wrap gap-1.5">
          {(['all', 'online', 'whitelisted', 'ops', 'banned'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setFilter(tab)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                filter === tab ? 'bg-emerald-600 text-white' : 'bg-[#0e1116] text-slate-400 hover:text-white'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <form onSubmit={handleWhitelistAdd} className="flex items-center gap-2">
          <input
            type="text"
            value={whitelistName}
            onChange={(e) => setWhitelistName(e.target.value)}
            placeholder="Add to whitelist..."
            className="rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
          >
            <UserPlus size={14} /> Whitelist
          </button>
          <button
            type="button"
            onClick={() => void loadPlayers()}
            className="rounded-lg border border-[#2b3340] bg-[#0e1116] p-1.5 text-slate-300 hover:text-white"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </form>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-[#2b3340] bg-[#161b22] p-8 text-center text-sm text-slate-500">
          No players match this filter yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((p) => (
            <div
              key={p.name}
              className="flex items-center justify-between rounded-xl border border-[#2b3340] bg-[#161b22] p-4 hover:border-slate-500"
            >
              <div className="flex items-center gap-3">
                <img
                  src={`https://mc-heads.net/avatar/${encodeURIComponent(p.name)}/40`}
                  alt={p.name}
                  className="h-10 w-10 rounded border border-[#2b3340] bg-[#0e1116]"
                />
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-white">{p.name}</span>
                    {p.online && <span className="h-2 w-2 rounded-full bg-emerald-400" title="Online" />}
                    {p.op && <Shield size={13} className="text-amber-400" />}
                    {p.whitelisted && <CheckCircle2 size={13} className="text-sky-400" />}
                    {p.banned && <Ban size={13} className="text-rose-400" />}
                  </div>
                  <div className="font-mono text-[11px] text-slate-400">
                    {p.inventory.length} items • Lv.{p.xpLevel}
                  </div>
                </div>
              </div>

              <button
                onClick={() => setSelectedName(p.name)}
                className="flex items-center gap-1.5 rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500 hover:text-white"
              >
                <Backpack size={14} className="text-emerald-400" /> Inspect
              </button>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <MinecraftInventoryModal
          serverId={server.id}
          player={selected}
          onClose={() => setSelectedName(null)}
          onActionDone={() => {
            setTimeout(() => void loadPlayers(), 250);
          }}
        />
      )}
    </div>
  );
};
