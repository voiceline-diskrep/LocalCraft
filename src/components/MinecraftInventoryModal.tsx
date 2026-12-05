import React, { useEffect, useState } from 'react';
import {
  X,
  Send,
  Shield,
  Ban,
  UserX,
  Sparkles,
  Trash2,
  Gem,
  Sword,
  Pickaxe,
  Axe,
  Flame,
  FlaskConical,
  Heart,
  Beef,
  Box,
  Package,
  Compass,
  Minus,
} from 'lucide-react';
import type { InventoryItem, PlayerDetail } from '../types/server';

interface Props {
  serverId: string;
  player: PlayerDetail;
  onClose: () => void;
  onActionDone: () => void;
}

type SlotContainer = 'inventory' | 'armor' | 'offhand' | 'ender';

interface SelectedSlotRef {
  container: SlotContainer;
  slot: number;
}

function renderItemIcon(id: string): { icon: React.ReactNode; color: string } {
  if (id.includes('diamond')) return { icon: <Gem size={18} strokeWidth={1.75} />, color: '#4ee2ec' };
  if (id.includes('netherite')) return { icon: <Box size={18} strokeWidth={1.75} />, color: '#a89fa8' };
  if (id.includes('emerald')) return { icon: <Gem size={18} strokeWidth={1.75} />, color: '#52c41a' };
  if (id.includes('gold')) return { icon: <Gem size={18} strokeWidth={1.75} />, color: '#facc15' };
  if (id.includes('iron')) return { icon: <Box size={18} strokeWidth={1.75} />, color: '#e2e8f0' };
  if (id.includes('sword')) return { icon: <Sword size={18} strokeWidth={1.75} />, color: '#cbd5e1' };
  if (id.includes('pickaxe')) return { icon: <Pickaxe size={18} strokeWidth={1.75} />, color: '#cbd5e1' };
  if (id.includes('axe')) return { icon: <Axe size={18} strokeWidth={1.75} />, color: '#cbd5e1' };
  if (id.includes('bow')) return { icon: <Compass size={18} strokeWidth={1.75} />, color: '#d97706' };
  if (id.includes('apple') || id.includes('bread') || id.includes('beef') || id.includes('carrot'))
    return { icon: <Beef size={18} strokeWidth={1.75} />, color: '#f87171' };
  if (id.includes('potion')) return { icon: <FlaskConical size={18} strokeWidth={1.75} />, color: '#c084fc' };
  if (id.includes('torch') || id.includes('lantern')) return { icon: <Flame size={18} strokeWidth={1.75} />, color: '#fbbf24' };
  if (id.includes('chest') || id.includes('shulker')) return { icon: <Package size={18} strokeWidth={1.75} />, color: '#d97706' };
  return { icon: <Box size={18} strokeWidth={1.75} />, color: '#e2e8f0' };
}

function formatItemLabel(id: string): string {
  const clean = id.includes(':') ? id.split(':')[1] : id;
  return clean
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function formatSlotLabel(ref: SelectedSlotRef): string {
  if (ref.container === 'offhand') return 'Offhand';
  if (ref.container === 'armor') {
    if (ref.slot === 103) return 'Helmet';
    if (ref.slot === 102) return 'Chestplate';
    if (ref.slot === 101) return 'Leggings';
    if (ref.slot === 100) return 'Boots';
    return 'Armor';
  }
  if (ref.container === 'ender') return `Ender Chest #${ref.slot + 1}`;
  if (ref.slot >= 0 && ref.slot <= 8) return `Hotbar #${ref.slot + 1}`;
  return `Inventory #${ref.slot - 8}`;
}

const McSlot: React.FC<{
  item?: InventoryItem | null;
  placeholder?: string;
  selected?: boolean;
  onHover: (item: InventoryItem | null, e?: React.MouseEvent) => void;
  onClick?: (item: InventoryItem) => void;
}> = ({ item, placeholder, selected, onHover, onClick }) => {
  const [texStage, setTexStage] = useState<'item' | 'block' | 'icon'>('item');
  useEffect(() => {
    setTexStage('item');
  }, [item?.id]);
  const visual = item ? renderItemIcon(item.id) : null;
  const bareId = item ? (item.id.includes(':') ? item.id.split(':')[1] : item.id) : '';
  const imgSrc =
    item && texStage === 'item'
      ? `./mc-items/${bareId}.png`
      : item && texStage === 'block'
        ? `./mc-blocks/${bareId}.png`
        : null;

  return (
    <div
      className={`mc-slot relative flex h-11 w-11 items-center justify-center ${
        item ? 'cursor-pointer' : 'cursor-default'
      } ${selected ? 'ring-2 ring-[#f2c94c] ring-offset-1 ring-offset-[#373737] z-10' : ''}`}
      onMouseEnter={(e) => onHover(item ?? null, e)}
      onMouseMove={(e) => onHover(item ?? null, e)}
      onMouseLeave={() => onHover(null)}
      onClick={() => item && onClick?.(item)}
    >
      {item && visual ? (
        <>
          {imgSrc ? (
            <img
              src={imgSrc}
              alt={item.id}
              onError={() => setTexStage((prev) => (prev === 'item' ? 'block' : 'icon'))}
              className="h-8 w-8 object-contain"
              style={{ imageRendering: 'pixelated' }}
              draggable={false}
            />
          ) : (
            <span className="drop-shadow-[1px_1px_0_#000]" style={{ color: visual.color }}>
              {visual.icon}
            </span>
          )}
          {item.enchantments && item.enchantments.length > 0 && (
            <span className="pointer-events-none absolute inset-0 bg-purple-500/20" />
          )}
          {item.count > 1 && (
            <span className="tabular-nums absolute bottom-0.5 right-1 font-mono text-[11px] font-semibold text-white drop-shadow-[1px_1px_0_#000]">
              {item.count}
            </span>
          )}
        </>
      ) : (
        placeholder && <span className="text-[10px] font-semibold text-[#555555]/75">{placeholder}</span>
      )}
    </div>
  );
};

export const MinecraftInventoryModal: React.FC<Props> = ({ serverId, player, onClose, onActionDone }) => {
  const [tab, setTab] = useState<'inventory' | 'ender'>('inventory');
  const [hovered, setHovered] = useState<{ item: InventoryItem; x: number; y: number } | null>(null);
  const [selectedRef, setSelectedRef] = useState<SelectedSlotRef | null>(null);
  const [giveItem, setGiveItem] = useState('minecraft:diamond 1');
  const [msgText, setMsgText] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const bySlot = new Map<number, InventoryItem>();
  for (const item of player.inventory) bySlot.set(item.slot, item);

  const enderBySlot = new Map<number, InventoryItem>();
  for (const item of player.enderChest) enderBySlot.set(item.slot, item);

  const armorMap = new Map<number, InventoryItem>();
  for (const item of player.armor) armorMap.set(item.slot, item);

  const getSelectedItem = (): InventoryItem | null => {
    if (!selectedRef) return null;
    if (selectedRef.container === 'offhand') return player.offhand;
    if (selectedRef.container === 'armor') return armorMap.get(selectedRef.slot) ?? null;
    if (selectedRef.container === 'ender') return enderBySlot.get(selectedRef.slot) ?? null;
    return bySlot.get(selectedRef.slot) ?? null;
  };

  const selectedItem = getSelectedItem();

  useEffect(() => {
    if (selectedRef && !selectedItem) {
      setSelectedRef(null);
    }
  }, [selectedRef, selectedItem]);

  const runAction = async (
    type: Parameters<typeof window.localcraft.playerAction>[1]['type'],
    arg?: string,
    reason?: string
  ) => {
    try {
      const res = await window.localcraft.playerAction(serverId, {
        type,
        player: player.name,
        arg,
        reason,
      });
      setFeedback(res || `Executed ${type} on ${player.name}`);
      onActionDone();
    } catch (err) {
      setFeedback(String(err));
    }
  };

  const handleRemoveFromSlot = async (amount: number | 'all') => {
    if (!selectedRef || !selectedItem) return;
    setRemoving(true);
    try {
      const hasMeta = Boolean(selectedItem.displayName || (selectedItem.enchantments && selectedItem.enchantments.length > 0));
      const res = await window.localcraft.playerAction(serverId, {
        type: 'remove_slot',
        player: player.name,
        container: selectedRef.container,
        slot: selectedRef.slot,
        itemId: selectedItem.id,
        currentCount: selectedItem.count,
        removeAmount: amount,
        hasMeta,
      });
      const label = selectedItem.displayName || formatItemLabel(selectedItem.id);
      setFeedback(
        res?.trim() ||
          `Removed ${amount === 'all' ? `${selectedItem.count}x` : `${amount}x`} ${label} from ${formatSlotLabel(selectedRef)}`
      );
      if (amount === 'all' || amount >= selectedItem.count) {
        setSelectedRef(null);
      }
      onActionDone();
    } catch (err) {
      setFeedback(String(err));
    } finally {
      setRemoving(false);
    }
  };

  const handleHover = (item: InventoryItem | null, e?: React.MouseEvent) => {
    if (!item || !e) {
      setHovered(null);
      return;
    }
    setHovered({ item, x: e.clientX, y: e.clientY });
  };

  const toggleSelect = (container: SlotContainer, slot: number) => {
    if (selectedRef && selectedRef.container === container && selectedRef.slot === slot) {
      setSelectedRef(null);
    } else {
      setSelectedRef({ container, slot });
    }
  };

  const isSelected = (container: SlotContainer, slot: number) =>
    selectedRef !== null && selectedRef.container === container && selectedRef.slot === slot;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/[0.08] bg-[#16171a] p-6 shadow-2xl">
        {/* Header */}
        <div className="mb-4 flex items-center justify-between border-b border-white/[0.06] pb-4">
          <div className="flex items-center gap-3">
            <img
              src={`https://mc-heads.net/avatar/${encodeURIComponent(player.name)}/40`}
              alt={player.name}
              className="h-10 w-10 rounded-lg border border-white/[0.08] bg-[#101113]"
            />
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-medium text-white">{player.name}</h3>
                <span className={`text-xs ${player.online ? 'text-emerald-400' : 'text-zinc-500'}`}>
                  {player.online ? 'Online' : 'Offline'}
                </span>
                {player.op && <span className="text-xs text-amber-400">• Operator</span>}
              </div>
              <div className="tabular-nums font-mono text-xs text-zinc-400">
                {player.dimension.replace('minecraft:', '')} • {player.position.x}, {player.position.y},{' '}
                {player.position.z} • {player.gamemode}
              </div>
            </div>
          </div>
          <button onClick={onClose} className="text-zinc-400 hover:text-white">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* Health / Food / XP */}
        <div className="mb-4 grid grid-cols-3 gap-3 text-xs">
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-[#101113] px-3 py-2">
            <Heart size={14} strokeWidth={1.5} className="text-rose-400" />
            <span className="text-zinc-400">Health</span>
            <span className="tabular-nums ml-auto font-medium text-white">
              {Number.isInteger(player.health) ? player.health : player.health.toFixed(1)} / 20
            </span>
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-[#101113] px-3 py-2">
            <Beef size={14} strokeWidth={1.5} className="text-amber-400" />
            <span className="text-zinc-400">Hunger</span>
            <span className="tabular-nums ml-auto font-medium text-white">{player.food} / 20</span>
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-[#101113] px-3 py-2">
            <Sparkles size={14} strokeWidth={1.5} className="text-emerald-400" />
            <span className="text-zinc-400">XP level</span>
            <span className="tabular-nums ml-auto font-medium text-white">Lv. {player.xpLevel}</span>
          </div>
        </div>

        {/* Authentic Minecraft GUI Panel */}
        <div className="mc-gui-panel mx-auto mb-3 w-fit rounded-sm p-4 text-[#3f3f3f]">
          <div className="mb-3 flex items-center justify-between">
            <span className="font-mono text-sm font-semibold">
              {tab === 'inventory' ? 'Player inventory' : 'Ender chest'}
            </span>
            <div className="flex gap-1">
              <button
                onClick={() => {
                  setTab('inventory');
                  setSelectedRef(null);
                }}
                className={`border px-2.5 py-0.5 font-mono text-xs ${
                  tab === 'inventory'
                    ? 'border-[#373737] bg-[#8b8b8b] font-semibold text-white'
                    : 'border-[#555] bg-[#b0b0b0] text-[#333]'
                }`}
              >
                Inventory
              </button>
              <button
                onClick={() => {
                  setTab('ender');
                  setSelectedRef(null);
                }}
                className={`border px-2.5 py-0.5 font-mono text-xs ${
                  tab === 'ender'
                    ? 'border-[#373737] bg-[#8b8b8b] font-semibold text-white'
                    : 'border-[#555] bg-[#b0b0b0] text-[#333]'
                }`}
              >
                Ender chest
              </button>
            </div>
          </div>

          {tab === 'inventory' ? (
            <div>
              <div className="mb-3 flex items-center justify-between">
                <div className="flex gap-1">
                  <McSlot
                    item={armorMap.get(103)}
                    placeholder="HELM"
                    selected={isSelected('armor', 103)}
                    onHover={handleHover}
                    onClick={() => toggleSelect('armor', 103)}
                  />
                  <McSlot
                    item={armorMap.get(102)}
                    placeholder="CHEST"
                    selected={isSelected('armor', 102)}
                    onHover={handleHover}
                    onClick={() => toggleSelect('armor', 102)}
                  />
                  <McSlot
                    item={armorMap.get(101)}
                    placeholder="LEGS"
                    selected={isSelected('armor', 101)}
                    onHover={handleHover}
                    onClick={() => toggleSelect('armor', 101)}
                  />
                  <McSlot
                    item={armorMap.get(100)}
                    placeholder="BOOTS"
                    selected={isSelected('armor', 100)}
                    onHover={handleHover}
                    onClick={() => toggleSelect('armor', 100)}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-medium">Offhand</span>
                  <McSlot
                    item={player.offhand}
                    placeholder="OFF"
                    selected={isSelected('offhand', -106)}
                    onHover={handleHover}
                    onClick={() => toggleSelect('offhand', -106)}
                  />
                </div>
              </div>

              <div className="mb-2 grid grid-cols-9 gap-1">
                {Array.from({ length: 27 }, (_, idx) => {
                  const slot = idx + 9;
                  return (
                    <McSlot
                      key={slot}
                      item={bySlot.get(slot)}
                      selected={isSelected('inventory', slot)}
                      onHover={handleHover}
                      onClick={() => toggleSelect('inventory', slot)}
                    />
                  );
                })}
              </div>

              <div className="grid grid-cols-9 gap-1 border-t-2 border-[#8b8b8b] pt-2">
                {Array.from({ length: 9 }, (_, slot) => (
                  <McSlot
                    key={slot}
                    item={bySlot.get(slot)}
                    selected={isSelected('inventory', slot)}
                    onHover={handleHover}
                    onClick={() => toggleSelect('inventory', slot)}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-9 gap-1">
              {Array.from({ length: 27 }, (_, slot) => (
                <McSlot
                  key={slot}
                  item={enderBySlot.get(slot)}
                  selected={isSelected('ender', slot)}
                  onHover={handleHover}
                  onClick={() => toggleSelect('ender', slot)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Selected Individual Item Removal Bar */}
        <div className="mb-4">
          {selectedRef && selectedItem ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f2c94c]/30 bg-[#f2c94c]/5 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-medium text-white">
                  <span className="truncate">{selectedItem.displayName || formatItemLabel(selectedItem.id)}</span>
                  <span className="tabular-nums rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-[#f2c94c]">
                    ×{selectedItem.count}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-zinc-400">
                  {formatSlotLabel(selectedRef)} • {selectedItem.id.includes(':') ? selectedItem.id : `minecraft:${selectedItem.id}`}
                </div>
              </div>

              {player.online ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedItem.count > 1 && (
                    <button
                      type="button"
                      disabled={removing}
                      onClick={() => void handleRemoveFromSlot(1)}
                      className="flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                    >
                      <Minus size={12} /> Remove 1
                    </button>
                  )}
                  {selectedItem.count >= 4 && (
                    <button
                      type="button"
                      disabled={removing}
                      onClick={() => void handleRemoveFromSlot(Math.floor(selectedItem.count / 2))}
                      className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                    >
                      Remove {Math.floor(selectedItem.count / 2)}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={removing}
                    onClick={() => void handleRemoveFromSlot('all')}
                    className="flex items-center gap-1 rounded-lg bg-rose-500 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
                  >
                    <Trash2 size={12} /> {selectedItem.count > 1 ? 'Remove stack' : 'Remove item'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedRef(null)}
                    className="rounded-lg p-1 text-zinc-400 hover:text-white"
                    title="Deselect"
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <span className="text-[11px] text-zinc-400">Player must be online to remove items live</span>
              )}
            </div>
          ) : (
            <div className="text-center text-[11px] text-zinc-500">
              Click any item slot above (inventory, armor, offhand, or ender chest) to remove 1 or delete that item.
            </div>
          )}
        </div>

        {/* Interactive Controls */}
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              type="text"
              value={giveItem}
              onChange={(e) => setGiveItem(e.target.value)}
              placeholder="minecraft:diamond 16"
              className="flex-1 rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-1.5 font-mono text-xs text-white focus:border-white/25 focus:outline-none"
            />
            <button
              onClick={() => void runAction('give', giveItem)}
              className="flex items-center gap-1.5 rounded-lg bg-[#f2c94c] px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-[#f5d46b]"
            >
              <Sparkles size={14} strokeWidth={1.75} /> Give item
            </button>
            <button
              onClick={() => void runAction('clear')}
              className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
            >
              <Trash2 size={14} strokeWidth={1.5} /> Clear all
            </button>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={msgText}
              onChange={(e) => setMsgText(e.target.value)}
              placeholder={`Message ${player.name}`}
              className="flex-1 rounded-lg border border-white/[0.08] bg-[#101113] px-3 py-1.5 text-xs text-white focus:border-white/25 focus:outline-none"
            />
            <button
              onClick={() => {
                if (!msgText.trim()) return;
                void runAction('message', msgText);
                setMsgText('');
              }}
              className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1b1c20] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/[0.08]"
            >
              <Send size={14} strokeWidth={1.5} /> Send
            </button>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {(['survival', 'creative', 'adventure', 'spectator'] as const).map((gm) => (
              <button
                key={gm}
                onClick={() => void runAction('gamemode', gm)}
                className="rounded-lg border border-white/[0.08] bg-[#101113] px-2.5 py-1 text-xs capitalize text-zinc-300 hover:border-white/25"
              >
                {gm}
              </button>
            ))}
            <div className="flex-1" />
            <button
              onClick={() => void runAction(player.op ? 'deop' : 'op')}
              className="flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-300 hover:bg-amber-500/20"
            >
              <Shield size={13} strokeWidth={1.5} /> {player.op ? 'De-OP' : 'Make OP'}
            </button>
            <button
              onClick={() => void runAction('kick', undefined, 'Kicked by LocalCraft Admin')}
              className="flex items-center gap-1 rounded-lg border border-orange-500/30 bg-orange-500/10 px-2.5 py-1 text-xs text-orange-300 hover:bg-orange-500/20"
            >
              <UserX size={13} strokeWidth={1.5} /> Kick
            </button>
            <button
              onClick={() => void runAction(player.banned ? 'pardon' : 'ban', undefined, 'Banned by LocalCraft Admin')}
              className="flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/20"
            >
              <Ban size={13} strokeWidth={1.5} /> {player.banned ? 'Unban' : 'Ban'}
            </button>
          </div>

          {feedback && <div className="text-xs text-emerald-400">{feedback}</div>}
        </div>
      </div>

      {/* Floating Minecraft Item Tooltip */}
      {hovered && (
        <div
          className="mc-tooltip pointer-events-none fixed z-[60] rounded-sm px-2.5 py-1.5 font-mono text-xs"
          style={{ left: hovered.x + 14, top: hovered.y + 14 }}
        >
          <div className="font-semibold text-white">
            {hovered.item.displayName || formatItemLabel(hovered.item.id)}
          </div>
          {hovered.item.enchantments?.map((e, idx) => (
            <div key={idx} className="text-[#a8a8ff]">
              {formatItemLabel(e.id)} {e.level}
            </div>
          ))}
          <div className="text-[10px] text-zinc-400">
            {hovered.item.id.includes(':') ? hovered.item.id : `minecraft:${hovered.item.id}`}
          </div>
          <div className="mt-0.5 text-[10px] text-[#f2c94c]">Click slot to remove</div>
        </div>
      )}
    </div>
  );
};
