import fs from 'node:fs';
import path from 'node:path';
import nbt from 'prismarine-nbt';
import type { InventoryItem, PlayerDetail, ServerProfile } from '../../src/types/server';
import type { ServerProcessManager } from './ServerProcessManager';

function readJsonArray<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/**
 * Lightweight recursive-descent SNBT parser for live Minecraft RCON `data get entity` responses.
 * Handles compounds {...}, lists [...], typed arrays [I;...], quoted/unquoted keys,
 * single & double quoted strings, and numeric suffixes (b/s/l/f/d).
 */
export function parseSnbt(input: string): unknown {
  let i = 0;
  const len = input.length;

  const skipWs = () => {
    while (i < len && /\s/.test(input[i])) i++;
  };

  const parseString = (quote: string): string => {
    i++; // skip opening quote
    let out = '';
    while (i < len && input[i] !== quote) {
      if (input[i] === '\\' && i + 1 < len) {
        i++;
        out += input[i++];
      } else {
        out += input[i++];
      }
    }
    if (i < len && input[i] === quote) i++;
    return out;
  };

  const parseUnquoted = (): string => {
    const start = i;
    while (i < len && !/[\s,:\[\]{}]/.test(input[i])) i++;
    return input.slice(start, i);
  };

  const parsePrimitive = (raw: string): unknown => {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (/^-?\d+[bBsSlL]$/.test(raw)) return parseInt(raw.slice(0, -1), 10);
    if (/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[fFdD]?$/.test(raw)) return parseFloat(raw);
    return raw;
  };

  const parseValue = (): unknown => {
    skipWs();
    if (i >= len) return undefined;
    const ch = input[i];
    if (ch === '{') return parseCompound();
    if (ch === '[') return parseList();
    if (ch === '"' || ch === "'") return parseString(ch);
    return parsePrimitive(parseUnquoted());
  };

  const parseCompound = (): Record<string, unknown> => {
    i++; // skip '{'
    const obj: Record<string, unknown> = {};
    skipWs();
    while (i < len && input[i] !== '}') {
      skipWs();
      if (input[i] === '}') break;
      const key = input[i] === '"' || input[i] === "'" ? parseString(input[i]) : parseUnquoted();
      skipWs();
      if (input[i] === ':') i++;
      const val = parseValue();
      if (key) obj[key] = val;
      skipWs();
      if (input[i] === ',') i++;
    }
    if (i < len && input[i] === '}') i++;
    return obj;
  };

  const parseList = (): unknown[] => {
    i++; // skip '['
    skipWs();
    // Handle typed arrays like [I; 1, 2, 3] or [B; ...] or [L; ...]
    if (i + 1 < len && /[BIL]/.test(input[i]) && input[i + 1] === ';') {
      i += 2;
    }
    const arr: unknown[] = [];
    skipWs();
    while (i < len && input[i] !== ']') {
      arr.push(parseValue());
      skipWs();
      if (input[i] === ',') i++;
      skipWs();
    }
    if (i < len && input[i] === ']') i++;
    return arr;
  };

  return parseValue();
}

function extractSnbtPayload(rconResponse: string): string | null {
  const marker = 'has the following entity data:';
  const idx = rconResponse.indexOf(marker);
  if (idx === -1) return null;
  return rconResponse.slice(idx + marker.length).trim();
}

function parseSingleItem(obj: Record<string, unknown>, slotOverride?: number): InventoryItem | null {
  const rawId = typeof obj.id === 'string' ? obj.id : '';
  const id = rawId.replace(/^minecraft:/, '');
  if (!id || id === 'air') return null;

  const slot = slotOverride !== undefined ? slotOverride : Number(obj.Slot ?? obj.slot ?? 0);
  const count = Number(obj.count ?? obj.Count ?? 1);

  let displayName: string | undefined;
  const enchantments: Array<{ id: string; level: number }> = [];

  // Legacy 1.16 - 1.20.4 `tag`
  if (obj.tag && typeof obj.tag === 'object') {
    const tagObj = obj.tag as Record<string, unknown>;
    if (tagObj.display && typeof tagObj.display === 'object') {
      const rawName = (tagObj.display as Record<string, unknown>).Name;
      if (typeof rawName === 'string') {
        try {
          const parsed = JSON.parse(rawName);
          displayName = typeof parsed === 'string' ? parsed : parsed?.text;
        } catch {
          displayName = rawName;
        }
      }
    }
    if (Array.isArray(tagObj.Enchantments)) {
      for (const e of tagObj.Enchantments) {
        if (e && typeof e === 'object') {
          const eo = e as Record<string, unknown>;
          const eid = String(eo.id ?? '').replace(/^minecraft:/, '');
          if (eid) enchantments.push({ id: eid, level: Number(eo.lvl ?? 1) });
        }
      }
    }
  }

  // Modern 1.20.5 - 26.3 `components`
  if (obj.components && typeof obj.components === 'object') {
    const comp = obj.components as Record<string, unknown>;
    const rawCustomName = comp['minecraft:custom_name'] ?? comp['custom_name'];
    if (typeof rawCustomName === 'string') {
      try {
        const parsed = JSON.parse(rawCustomName);
        displayName = typeof parsed === 'string' ? parsed : parsed?.text;
      } catch {
        displayName = rawCustomName.replace(/^"|"$/g, '');
      }
    } else if (rawCustomName && typeof rawCustomName === 'object') {
      const text = (rawCustomName as Record<string, unknown>).text;
      if (typeof text === 'string') displayName = text;
    }

    const rawEnch = comp['minecraft:enchantments'] ?? comp['enchantments'];
    if (rawEnch && typeof rawEnch === 'object') {
      const enchObj = rawEnch as Record<string, unknown>;
      const levels =
        enchObj.levels && typeof enchObj.levels === 'object'
          ? (enchObj.levels as Record<string, unknown>)
          : enchObj;
      for (const [k, v] of Object.entries(levels)) {
        if (typeof v === 'number') {
          enchantments.push({ id: k.replace(/^minecraft:/, ''), level: v });
        }
      }
    }
  }

  return {
    slot,
    id,
    count,
    displayName,
    enchantments: enchantments.length > 0 ? enchantments : undefined,
  };
}

export function parseItemArray(rawList: unknown): InventoryItem[] {
  if (!Array.isArray(rawList)) return [];
  const items: InventoryItem[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const item = parseSingleItem(entry as Record<string, unknown>);
    if (item) items.push(item);
  }
  return items;
}

export function parseEquipmentCompound(rawEquip: unknown): {
  armor: InventoryItem[];
  offhand: InventoryItem | null;
} {
  const armor: InventoryItem[] = [];
  let offhand: InventoryItem | null = null;
  if (!rawEquip || typeof rawEquip !== 'object') return { armor, offhand };

  const eq = rawEquip as Record<string, unknown>;
  const slotMap: Array<[string, number]> = [
    ['feet', 100],
    ['legs', 101],
    ['chest', 102],
    ['head', 103],
  ];
  for (const [key, slot] of slotMap) {
    if (eq[key] && typeof eq[key] === 'object') {
      const item = parseSingleItem(eq[key] as Record<string, unknown>, slot);
      if (item) armor.push(item);
    }
  }
  if (eq.offhand && typeof eq.offhand === 'object') {
    offhand = parseSingleItem(eq.offhand as Record<string, unknown>, -106);
  }
  return { armor, offhand };
}

function findPlayerDatFile(serverDir: string, uuid: string): string | null {
  const candidates = [
    // Minecraft 26.x layout
    path.join(serverDir, 'world', 'players', 'data', `${uuid}.dat`),
    // Classic 1.16 - 1.21 layout
    path.join(serverDir, 'world', 'playerdata', `${uuid}.dat`),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function toNamespacedItemId(id: string): string {
  const clean = id.trim();
  if (!clean) return 'minecraft:air';
  return clean.includes(':') ? clean : `minecraft:${clean}`;
}

export function resolveMcSlotName(
  container: 'inventory' | 'armor' | 'offhand' | 'ender',
  slot: number
): string | null {
  if (container === 'offhand') return 'weapon.offhand';
  if (container === 'armor') {
    if (slot === 103) return 'armor.head';
    if (slot === 102) return 'armor.chest';
    if (slot === 101) return 'armor.legs';
    if (slot === 100) return 'armor.feet';
    return null;
  }
  if (container === 'ender') {
    if (slot >= 0 && slot <= 26) return `enderchest.${slot}`;
    return null;
  }
  // container === 'inventory'
  if (slot >= 0 && slot <= 8) return `hotbar.${slot}`;
  if (slot >= 9 && slot <= 35) return `inventory.${slot - 9}`;
  return null;
}

export interface PlayerActionPayload {
  type:
    | 'whitelist_add'
    | 'whitelist_remove'
    | 'ban'
    | 'pardon'
    | 'kick'
    | 'op'
    | 'deop'
    | 'message'
    | 'gamemode'
    | 'give'
    | 'clear'
    | 'remove_slot'
    | 'tp';
  player: string;
  arg?: string;
  reason?: string;
  container?: 'inventory' | 'armor' | 'offhand' | 'ender';
  slot?: number;
  itemId?: string;
  currentCount?: number;
  removeAmount?: number | 'all';
  hasMeta?: boolean;
}

export class PlayerService {
  constructor(private readonly processManager: ServerProcessManager) {}

  async listPlayers(profile: ServerProfile): Promise<PlayerDetail[]> {
    const dir = profile.directory;
    const whitelist = readJsonArray<{ uuid: string; name: string }>(path.join(dir, 'whitelist.json'));
    const banned = readJsonArray<{ uuid: string; name: string; reason?: string }>(path.join(dir, 'banned-players.json'));
    const ops = readJsonArray<{ uuid: string; name: string }>(path.join(dir, 'ops.json'));
    const usercache = readJsonArray<{ uuid: string; name: string }>(path.join(dir, 'usercache.json'));

    const inst = this.processManager.getInstance(profile.id);
    const onlineNames = new Set(inst ? Array.from(inst.onlinePlayers) : []);

    const whitelistSet = new Set(whitelist.map((w) => w.name.toLowerCase()));
    const opSet = new Set(ops.map((o) => o.name.toLowerCase()));
    const banMap = new Map(banned.map((b) => [b.name.toLowerCase(), b.reason || 'Banned by operator']));

    const byName = new Map<string, { name: string; uuid: string }>();
    for (const entry of [...usercache, ...whitelist, ...ops, ...banned]) {
      if (entry.name) {
        byName.set(entry.name.toLowerCase(), { name: entry.name, uuid: entry.uuid || '' });
      }
    }
    for (const online of onlineNames) {
      if (!byName.has(online.toLowerCase())) {
        byName.set(online.toLowerCase(), { name: online, uuid: '' });
      }
    }

    const details: PlayerDetail[] = [];

    for (const [lower, base] of byName.entries()) {
      const isOnline = onlineNames.has(base.name);
      let health = 20;
      let food = 20;
      let xpLevel = 0;
      let gamemode = 'survival';
      let dimension = 'minecraft:overworld';
      let position = { x: 0, y: 64, z: 0 };
      let inventory: InventoryItem[] = [];
      let armor: InventoryItem[] = [];
      let offhand: InventoryItem | null = null;
      let enderChest: InventoryItem[] = [];

      // 1. Read offline/cached playerdata (.dat) using nbt.simplify (supports both MC 26.x and 1.16-1.21!)
      if (base.uuid) {
        const datPath = findPlayerDatFile(dir, base.uuid);
        if (datPath) {
          try {
            const buf = fs.readFileSync(datPath);
            const { parsed } = await nbt.parse(buf);
            const val = nbt.simplify(parsed) as Record<string, unknown>;

            if (typeof val.Health === 'number') health = Math.round(val.Health * 10) / 10;
            if (typeof val.foodLevel === 'number') food = Math.round(val.foodLevel);
            if (typeof val.XpLevel === 'number') xpLevel = Math.round(val.XpLevel);
            if (typeof val.Dimension === 'string') dimension = val.Dimension;

            const gmNum = Number(val.playerGameType ?? 0);
            gamemode = ['survival', 'creative', 'adventure', 'spectator'][gmNum] ?? 'survival';

            if (Array.isArray(val.Pos) && val.Pos.length >= 3) {
              position = {
                x: Math.round(Number(val.Pos[0]) * 10) / 10,
                y: Math.round(Number(val.Pos[1]) * 10) / 10,
                z: Math.round(Number(val.Pos[2]) * 10) / 10,
              };
            }

            const allItems = parseItemArray(val.Inventory);
            inventory = allItems.filter((i) => i.slot >= 0 && i.slot <= 35);
            armor = allItems.filter((i) => i.slot >= 100 && i.slot <= 103);
            offhand = allItems.find((i) => i.slot === -106) ?? null;

            // MC 1.21.5+ / 26.3 stores equipped armor & offhand in `equipment` compound
            if (val.equipment) {
              const eq = parseEquipmentCompound(val.equipment);
              if (eq.armor.length > 0) armor = eq.armor;
              if (eq.offhand) offhand = eq.offhand;
            }

            enderChest = parseItemArray(val.EnderItems);
          } catch {
            // ignore corrupted/locked dat
          }
        }
      }

      // 2. If player is ONLINE, ensure RCON is connected and query live Health, Hunger, XP, Gamemode, Dimension, Pos, Inventory, Equipment & EnderItems!
      if (isOnline) {
        const rcon = await this.processManager.ensureRcon(profile.id);
        if (rcon) {
          try {
            const query = async (field: string): Promise<unknown> => {
              const raw = await rcon.send(`data get entity ${base.name} ${field}`);
              const payload = extractSnbtPayload(raw);
              return payload !== null ? parseSnbt(payload) : undefined;
            };

            // Run sequentially over the single RCON socket so packets never race or time out
            const liveHealth = await query('Health').catch(() => undefined);
            const liveFood = await query('foodLevel').catch(() => undefined);
            const liveXp = await query('XpLevel').catch(() => undefined);
            const liveGm = await query('playerGameType').catch(() => undefined);
            const liveDim = await query('Dimension').catch(() => undefined);
            const livePos = await query('Pos').catch(() => undefined);
            const liveInv = await query('Inventory').catch(() => undefined);
            const liveEquip = await query('equipment').catch(() => undefined);
            const liveEnder = await query('EnderItems').catch(() => undefined);

            if (typeof liveHealth === 'number') health = Math.round(liveHealth * 10) / 10;
            if (typeof liveFood === 'number') food = Math.round(liveFood);
            if (typeof liveXp === 'number') xpLevel = Math.round(liveXp);
            if (typeof liveGm === 'number') {
              gamemode = ['survival', 'creative', 'adventure', 'spectator'][liveGm] ?? gamemode;
            }
            if (typeof liveDim === 'string' && liveDim) dimension = liveDim;
            if (Array.isArray(livePos) && livePos.length >= 3) {
              position = {
                x: Math.round(Number(livePos[0]) * 10) / 10,
                y: Math.round(Number(livePos[1]) * 10) / 10,
                z: Math.round(Number(livePos[2]) * 10) / 10,
              };
            }

            if (Array.isArray(liveInv)) {
              const allItems = parseItemArray(liveInv);
              inventory = allItems.filter((i) => i.slot >= 0 && i.slot <= 35);
              const legacyArmor = allItems.filter((i) => i.slot >= 100 && i.slot <= 103);
              const legacyOffhand = allItems.find((i) => i.slot === -106) ?? null;
              armor = legacyArmor;
              offhand = legacyOffhand;
            }

            if (liveEquip && typeof liveEquip === 'object') {
              const eq = parseEquipmentCompound(liveEquip);
              if (eq.armor.length > 0) armor = eq.armor;
              if (eq.offhand) offhand = eq.offhand;
            }

            if (Array.isArray(liveEnder)) {
              enderChest = parseItemArray(liveEnder);
            }
          } catch {
            // ignore transient RCON error
          }
        }
      }

      details.push({
        uuid: base.uuid,
        name: base.name,
        online: isOnline,
        whitelisted: whitelistSet.has(lower),
        op: opSet.has(lower),
        banned: banMap.has(lower),
        banReason: banMap.get(lower),
        gamemode,
        health,
        food,
        xpLevel,
        dimension,
        position,
        inventory,
        armor,
        offhand,
        enderChest,
      });
    }

    return details.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  }

  async performAction(serverId: string, action: PlayerActionPayload): Promise<string> {
    const { type, player, arg, reason } = action;
    let cmd = '';
    switch (type) {
      case 'whitelist_add':
        cmd = `whitelist add ${player}`;
        break;
      case 'whitelist_remove':
        cmd = `whitelist remove ${player}`;
        break;
      case 'ban':
        cmd = reason ? `ban ${player} ${reason}` : `ban ${player}`;
        break;
      case 'pardon':
        cmd = `pardon ${player}`;
        break;
      case 'kick':
        cmd = reason ? `kick ${player} ${reason}` : `kick ${player}`;
        break;
      case 'op':
        cmd = `op ${player}`;
        break;
      case 'deop':
        cmd = `deop ${player}`;
        break;
      case 'message':
        cmd = `msg ${player} ${arg || ''}`;
        break;
      case 'gamemode':
        cmd = `gamemode ${arg || 'survival'} ${player}`;
        break;
      case 'give':
        cmd = `give ${player} ${arg || 'minecraft:diamond 1'}`;
        break;
      case 'clear':
        cmd = arg ? `clear ${player} ${arg}` : `clear ${player}`;
        break;
      case 'remove_slot': {
        const container = action.container ?? 'inventory';
        const slot = action.slot ?? 0;
        const mcSlot = resolveMcSlotName(container, slot);
        if (!mcSlot) throw new Error(`Invalid slot ${slot} in ${container}`);

        const currentCount = Math.max(1, action.currentCount ?? 1);
        const removeAmount = action.removeAmount ?? 'all';
        const removeAll = removeAmount === 'all' || removeAmount >= currentCount;

        if (removeAll) {
          cmd = `item replace entity ${player} ${mcSlot} with minecraft:air`;
        } else {
          const itemId = toNamespacedItemId(action.itemId || 'air');
          const remaining = Math.max(1, currentCount - removeAmount);
          if (action.hasMeta && container !== 'ender') {
            // Preserve enchantments/custom components on remaining items in stack
            cmd = `clear ${player} ${itemId} ${removeAmount}`;
          } else {
            cmd = `item replace entity ${player} ${mcSlot} with ${itemId} ${remaining}`;
          }
        }
        break;
      }
      case 'tp':
        cmd = `tp ${player} ${arg || '0 64 0'}`;
        break;
    }

    return this.processManager.sendCommand(serverId, cmd);
  }
}
