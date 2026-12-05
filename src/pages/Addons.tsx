import React, { useCallback, useEffect, useState } from 'react';
import { Puzzle, Upload, Search, Download, Trash2, Power } from 'lucide-react';
import type { AddonEntry, ModrinthProject, ServerProfile } from '../types/server';

interface Props {
  server: ServerProfile;
}

export const Addons: React.FC<Props> = ({ server }) => {
  const [addons, setAddons] = useState<AddonEntry[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ModrinthProject[]>([]);
  const [searching, setSearching] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const list = await window.localcraft.listAddons(server.id);
    setAddons(list);
  }, [server.id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (server.engine === 'vanilla') {
    return (
      <div className="rounded-xl border border-[#2b3340] bg-[#161b22] p-8 text-center">
        <Puzzle size={32} className="mx-auto mb-2 text-slate-500" />
        <h3 className="text-base font-semibold text-white">Vanilla Servers Don&apos;t Support Plugins or Mods</h3>
        <p className="mt-1 text-xs text-slate-400">
          Create a <strong>Paper</strong> server for plugins or a <strong>Forge</strong> server for mods.
        </p>
      </div>
    );
  }

  const label = server.engine === 'forge' || server.engine === 'fabric' ? 'Mods' : 'Plugins';

  const handleSearch = async (e?: React.FormEvent, overrideQuery?: string) => {
    e?.preventDefault();
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    setSearching(true);
    setError(null);
    try {
      const hits = await window.localcraft.searchModrinth(q, server.engine, server.mcVersion);
      setResults(hits);
    } catch (err) {
      setError(String(err));
    } finally {
      setSearching(false);
    }
  };

  const handleInstall = async (projectId: string) => {
    setInstallingId(projectId);
    setError(null);
    try {
      const updated = await window.localcraft.installModrinthAddon(server.id, projectId);
      setAddons(updated);
    } catch (err) {
      setError(String(err));
    } finally {
      setInstallingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Cracked Paper Helper Banner */}
      {server.engine === 'paper' && server.crackedMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <div>
            <div className="text-sm font-semibold text-amber-300">Cracked Paper Helpers</div>
            <p className="text-xs text-slate-300">
              Recommended for Cracked Paper servers: restore player skins & add <code>/login</code> protection.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => void handleSearch(undefined, 'SkinsRestorer')}
              className="rounded-lg border border-amber-500/40 bg-[#161b22] px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-500/10"
            >
              Find SkinsRestorer
            </button>
            <button
              onClick={() => void handleSearch(undefined, 'AuthMe')}
              className="rounded-lg border border-amber-500/40 bg-[#161b22] px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-500/10"
            >
              Find AuthMe
            </button>
          </div>
        </div>
      )}

      {/* Installed List */}
      <div className="rounded-xl border border-[#2b3340] bg-[#161b22] p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            Installed {label} ({addons.length})
          </h3>
          <button
            onClick={() => void window.localcraft.importAddonFile(server.id).then(setAddons)}
            className="flex items-center gap-1.5 rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-1.5 text-xs text-slate-200 hover:border-emerald-500"
          >
            <Upload size={14} /> Import .jar
          </button>
        </div>

        {addons.length === 0 ? (
          <p className="text-xs text-slate-500">No {label.toLowerCase()} installed yet.</p>
        ) : (
          <div className="space-y-2">
            {addons.map((a) => (
              <div
                key={a.fileName}
                className="flex items-center justify-between rounded-lg border border-[#2b3340] bg-[#0e1116] px-3.5 py-2.5"
              >
                <div>
                  <div className={`text-sm font-medium ${a.enabled ? 'text-white' : 'text-slate-500 line-through'}`}>
                    {a.name}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {(a.sizeBytes / 1024).toFixed(0)} KB • {a.enabled ? 'Enabled' : 'Disabled'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void window.localcraft.toggleAddon(server.id, a.fileName).then(setAddons)}
                    className={`rounded-lg border px-2.5 py-1 text-xs ${
                      a.enabled
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-[#2b3340] bg-[#161b22] text-slate-400'
                    }`}
                  >
                    <Power size={13} className="inline mr-1" />
                    {a.enabled ? 'On' : 'Off'}
                  </button>
                  <button
                    onClick={() => void window.localcraft.deleteAddon(server.id, a.fileName).then(setAddons)}
                    className="rounded-lg border border-rose-500/30 p-1.5 text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modrinth Browser */}
      <div className="rounded-xl border border-[#2b3340] bg-[#161b22] p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white">Search & Install from Modrinth ({server.engine} {server.mcVersion})</h3>
        <form onSubmit={handleSearch} className="flex gap-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${label.toLowerCase()} (e.g. EssentialsX, LuckPerms, JEI)...`}
            className="flex-1 rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={searching}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <Search size={14} /> {searching ? 'Searching...' : 'Search'}
          </button>
        </form>

        {error && <div className="text-xs text-rose-400">{error}</div>}

        {results.length > 0 && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {results.map((p) => (
              <div
                key={p.project_id}
                className="flex items-start justify-between gap-3 rounded-lg border border-[#2b3340] bg-[#0e1116] p-3"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-white">{p.title}</div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-slate-400">{p.description}</p>
                </div>
                <button
                  onClick={() => void handleInstall(p.project_id)}
                  disabled={installingId === p.project_id}
                  className="shrink-0 flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Download size={13} /> {installingId === p.project_id ? '...' : 'Install'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
