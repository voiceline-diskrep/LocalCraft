import React, { useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import type { ServerProfile } from '../types/server';

interface Props {
  server: ServerProfile | null;
  onClose: () => void;
  onDeleted: (warning?: string) => Promise<void>;
}

export const DeleteServerModal: React.FC<Props> = ({ server, onClose, onDeleted }) => {
  const [deleteFiles, setDeleteFiles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!server) return null;

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.localcraft.deleteServer(server.id, deleteFiles);
      if (!res.ok) {
        setError(res.warning || 'Could not delete server.');
        setBusy(false);
        return;
      }
      await onDeleted(res.warning);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#16171a] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
          <div className="flex items-center gap-2 text-base font-medium text-white">
            <AlertTriangle size={18} strokeWidth={1.75} className="text-rose-400" />
            Delete server
          </div>
          <button onClick={onClose} disabled={busy} className="text-zinc-400 hover:text-white disabled:opacity-40">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <div className="space-y-4 p-6">
          <p className="text-xs leading-relaxed text-zinc-300">
            Are you sure you want to delete <strong className="text-white">{server.name}</strong> ({server.engine}{' '}
            {server.mcVersion}, port {server.port})? If the server is running or paused, it will be stopped first.
          </p>

          <div className="rounded-xl border border-white/[0.07] bg-[#101113] p-3">
            <div className="text-[11px] text-zinc-500">Server folder</div>
            <div className="mt-0.5 break-all font-mono text-[11px] text-zinc-300">{server.directory}</div>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rose-500/20 bg-rose-500/5 p-3 text-xs text-zinc-200">
            <input
              type="checkbox"
              checked={deleteFiles}
              onChange={(e) => setDeleteFiles(e.target.checked)}
              disabled={busy}
              className="mt-0.5 h-4 w-4 accent-rose-500"
            />
            <div>
              <div className="font-medium text-white">Also delete world &amp; server files from disk</div>
              <div className="mt-0.5 text-[11px] text-zinc-400">
                Uncheck to only remove it from LocalCraft while keeping your world files intact.
              </div>
            </div>
          </label>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-lg border border-white/[0.08] px-4 py-2 text-xs text-zinc-300 hover:bg-white/[0.05] disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={busy}
              className="flex items-center gap-1.5 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
            >
              <Trash2 size={14} strokeWidth={1.75} />
              {busy ? 'Deleting...' : deleteFiles ? 'Delete permanently' : 'Remove from list'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
