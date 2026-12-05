import React, { useEffect, useRef, useState } from 'react';
import { Send, Terminal } from 'lucide-react';
import type { ConsoleLine, ServerProfile } from '../types/server';

interface Props {
  server: ServerProfile;
}

export const Console: React.FC<Props> = ({ server }) => {
  const [lines, setLines] = useState<ConsoleLine[]>([]);
  const [cmd, setCmd] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void window.localcraft.getConsoleHistory(server.id).then(setLines);
    const unsub = window.localcraft.onConsoleLine((line) => {
      if (line.serverId !== server.id) return;
      setLines((prev) => [...prev.slice(-499), line]);
    });
    return unsub;
  }, [server.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [lines]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmd.trim()) return;
    const toSend = cmd;
    setCmd('');
    try {
      await window.localcraft.sendCommand(server.id, toSend);
    } catch {
      // Server offline
    }
  };

  return (
    <div className="flex h-full flex-col rounded-xl border border-[#2b3340] bg-[#0e1116]">
      <div className="flex items-center justify-between border-b border-[#2b3340] bg-[#161b22] px-4 py-2.5 rounded-t-xl">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Terminal size={16} className="text-emerald-400" /> Live Console — {server.name}
        </div>
        <div className="flex gap-1.5">
          {['list', 'save-all', 'tps', 'whitelist list'].map((quick) => (
            <button
              key={quick}
              onClick={() => void window.localcraft.sendCommand(server.id, quick).catch(() => {})}
              className="rounded border border-[#2b3340] bg-[#0e1116] px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-emerald-500"
            >
              /{quick}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 font-mono text-xs leading-relaxed">
        {lines.length === 0 ? (
          <div className="text-slate-500">Console output will appear here when you start the server.</div>
        ) : (
          lines.map((line, i) => (
            <div
              key={i}
              className={
                line.level === 'ERROR'
                  ? 'text-rose-400'
                  : line.level === 'WARN'
                    ? 'text-amber-300'
                    : line.level === 'CMD'
                      ? 'text-sky-400 font-semibold'
                      : 'text-slate-300'
              }
            >
              <span className="mr-2 text-slate-500">[{line.timestamp}]</span>
              {line.text}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleSend} className="flex gap-2 border-t border-[#2b3340] bg-[#161b22] p-3 rounded-b-xl">
        <input
          type="text"
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          placeholder="Type a Minecraft command (e.g. say Hello, op Steve, gamerule keepInventory true)..."
          className="flex-1 rounded-lg border border-[#2b3340] bg-[#0e1116] px-3 py-2 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
        >
          <Send size={14} /> Send
        </button>
      </form>
    </div>
  );
};
