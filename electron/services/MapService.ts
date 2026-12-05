import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import nbt from 'prismarine-nbt';
import type { MapRegionTile, MapSnapshot, ServerProfile } from '../../src/types/server';
import type { PlayerService } from './PlayerService';

// Minimal CRC32 + PNG encoder using built-in zlib (zero native dependencies)
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): string {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter: None
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 1 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', compressed), pngChunk('IEND', Buffer.alloc(0))]);
  return png.toString('base64');
}

/**
 * Extracts block ID string from palette entries across all Minecraft versions:
 * - MC 1.16 - 1.21: { Name: "minecraft:grass_block" }
 * - MC 26.x:        "minecraft:grass_block" | { "": "minecraft:grass_block" } | { id: "minecraft:wildflowers", properties: ... }
 */
export function extractPaletteBlockName(entry: unknown): string {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    const obj = entry as Record<string, unknown>;
    if (typeof obj.Name === 'string') return obj.Name;
    if (typeof obj.id === 'string') return obj.id;
    if (typeof obj[''] === 'string') return obj[''];
  }
  return '';
}

function isTransparentAir(blockName: string): boolean {
  const b = blockName.replace(/^minecraft:/, '');
  return !b || b === 'air' || b === 'cave_air' || b === 'void_air' || b === 'barrier' || b === 'light';
}

function blockColor(blockName: string): [number, number, number] {
  const b = blockName.replace(/^minecraft:/, '');
  if (b.includes('water') || b.includes('kelp') || b.includes('seagrass') || b.includes('bubble_column')) return [45, 106, 200];
  if (b.includes('lava')) return [235, 95, 24];
  if (b.includes('cherry_leaves') || b.includes('pink_petals')) return [235, 166, 198];
  if (b.includes('spruce_leaves')) return [56, 94, 62];
  if (b.includes('birch_leaves')) return [98, 140, 68];
  if (b.includes('dark_oak_leaves')) return [46, 96, 36];
  if (b.includes('leaves') || b.includes('azalea') || b.includes('vine') || b.includes('moss')) return [58, 122, 46];
  if (b.includes('grass_block') || b === 'short_grass' || b === 'tall_grass' || b.includes('fern')) return [106, 166, 62];
  if (b.includes('flower') || b.includes('poppy') || b.includes('dandelion') || b.includes('tulip') || b.includes('bush')) return [124, 174, 72];
  if (b.includes('snow') || b.includes('powder_snow')) return [236, 244, 250];
  if (b.includes('ice')) return [154, 196, 240];
  if (b.includes('red_sand')) return [186, 104, 48];
  if (b.includes('sand') || b.includes('sandstone')) return [219, 207, 154];
  if (b.includes('birch_log') || b.includes('birch_planks')) return [212, 204, 178];
  if (b.includes('log') || b.includes('wood') || b.includes('planks') || b.includes('fence') || b.includes('stairs')) return [124, 92, 56];
  if (b.includes('netherrack') || b.includes('crimson') || b.includes('nether_brick')) return [122, 48, 48];
  if (b.includes('warped')) return [44, 118, 112];
  if (b.includes('soul_sand') || b.includes('soul_soil')) return [84, 66, 56];
  if (b.includes('end_stone')) return [218, 222, 158];
  if (b.includes('obsidian') || b.includes('basalt') || b.includes('blackstone')) return [46, 40, 56];
  if (b.includes('terracotta')) return [162, 102, 74];
  if (b.includes('clay')) return [158, 164, 178];
  if (b.includes('deepslate')) return [80, 82, 88];
  if (b.includes('gravel') || b.includes('stone') || b.includes('andesite') || b.includes('diorite') || b.includes('granite') || b.includes('ore') || b.includes('cobble')) return [128, 131, 136];
  if (b.includes('dirt') || b.includes('podzol') || b.includes('mud') || b.includes('path') || b.includes('farmland')) return [134, 96, 67];
  if (b.includes('wheat') || b.includes('hay')) return [204, 176, 62];
  return [108, 132, 92];
}

function toBigInt64(val: unknown): bigint {
  if (typeof val === 'bigint') return val;
  if (Array.isArray(val) && val.length === 2) {
    const hi = BigInt(val[0] >>> 0);
    const lo = BigInt(val[1] >>> 0);
    return (hi << 32n) | lo;
  }
  return BigInt(Number(val) || 0);
}

const yieldTick = () => new Promise<void>((resolve) => setImmediate(resolve));

interface ParsedSection {
  y: number;
  palette: string[];
  data: bigint[] | null;
  bitsPerEntry: number;
  entriesPerLong: number;
  mask: bigint;
}

interface CachedRegion {
  tile: MapRegionTile;
  parsedAt: number;
}

const REGION_REPARSE_COOLDOWN_MS = 20_000;
const MAX_NEW_REGIONS_PER_SNAPSHOT = 2;

export class MapService {
  private readonly cache = new Map<string, CachedRegion>();
  private readonly inFlight = new Map<string, Promise<MapRegionTile>>();

  constructor(private readonly playerService: PlayerService) {}

  /**
   * Resolves region directory across MC 26.x (`world/dimensions/minecraft/<dim>/region`),
   * Vanilla/Fabric/Forge (`world/region`, `world/DIM-1/region`, `world/DIM1/region`),
   * and Paper (`world_nether/DIM-1/region`, `world_the_end/DIM1/region`).
   */
  public resolveRegionDir(serverDir: string, dimension: 'overworld' | 'nether' | 'end'): string {
    const candidates =
      dimension === 'nether'
        ? [
            path.join(serverDir, 'world', 'dimensions', 'minecraft', 'the_nether', 'region'),
            path.join(serverDir, 'world', 'DIM-1', 'region'),
            path.join(serverDir, 'world_nether', 'DIM-1', 'region'),
          ]
        : dimension === 'end'
          ? [
              path.join(serverDir, 'world', 'dimensions', 'minecraft', 'the_end', 'region'),
              path.join(serverDir, 'world', 'DIM1', 'region'),
              path.join(serverDir, 'world_the_end', 'DIM1', 'region'),
            ]
          : [
              path.join(serverDir, 'world', 'dimensions', 'minecraft', 'overworld', 'region'),
              path.join(serverDir, 'world', 'region'),
            ];

    for (const dir of candidates) {
      if (fs.existsSync(dir)) return dir;
    }
    return candidates[0];
  }

  private async readSpawnPoint(serverDir: string): Promise<{ x: number; z: number }> {
    const levelDat = path.join(serverDir, 'world', 'level.dat');
    if (!fs.existsSync(levelDat)) return { x: 0, z: 0 };
    try {
      const { parsed } = await nbt.parse(fs.readFileSync(levelDat));
      const root = nbt.simplify(parsed) as Record<string, unknown>;
      const data = (root.Data as Record<string, unknown>) ?? root;
      if (typeof data.SpawnX === 'number' && typeof data.SpawnZ === 'number') {
        return { x: data.SpawnX, z: data.SpawnZ };
      }
      const spawn = data.spawn as { pos?: number[] } | undefined;
      if (spawn && Array.isArray(spawn.pos) && spawn.pos.length >= 3) {
        return { x: Number(spawn.pos[0]) || 0, z: Number(spawn.pos[2]) || 0 };
      }
    } catch {
      // ignore
    }
    return { x: 0, z: 0 };
  }

  private parseRegionDeduped(
    cacheKey: string,
    filePath: string,
    rx: number,
    rz: number,
    mtime: number
  ): Promise<MapRegionTile> {
    const existing = this.inFlight.get(cacheKey);
    if (existing) return existing;

    const promise = this.parseRegionFile(filePath, rx, rz, mtime)
      .then((tile) => {
        this.cache.set(cacheKey, { tile, parsedAt: Date.now() });
        return tile;
      })
      .finally(() => {
        this.inFlight.delete(cacheKey);
      });

    this.inFlight.set(cacheKey, promise);
    return promise;
  }

  private async parseRegionFile(filePath: string, rx: number, rz: number, mtime: number): Promise<MapRegionTile> {
    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(4096);
    fs.readSync(fd, header, 0, 4096, 0);

    const chunks = new Array<number>(1024).fill(0);
    const rgba = new Uint8Array(512 * 512 * 4);
    const heights = new Int16Array(512 * 512).fill(-32768);
    const baseColors = new Uint8Array(512 * 512 * 3);

    try {
      let processedSinceYield = 0;

      for (let idx = 0; idx < 1024; idx++) {
        const entry = header.readUInt32BE(idx * 4);
        const offsetSectors = entry >>> 8;
        const sectorCount = entry & 0xff;
        if (offsetSectors === 0 || sectorCount === 0) continue;

        chunks[idx] = 1;
        const cx = idx % 32;
        const cz = Math.floor(idx / 32);

        // Yield periodically so Electron's main thread stays completely responsive
        processedSinceYield++;
        if (processedSinceYield >= 24) {
          processedSinceYield = 0;
          await yieldTick();
        }

        const byteOffset = offsetSectors * 4096;
        const lenBuf = Buffer.alloc(5);
        fs.readSync(fd, lenBuf, 0, 5, byteOffset);
        const length = lenBuf.readUInt32BE(0);
        const compression = lenBuf[4];

        let decodedPerBlock = false;

        if (length > 1 && length < 4_000_000) {
          const payload = Buffer.alloc(length - 1);
          fs.readSync(fd, payload, 0, length - 1, byteOffset + 5);
          try {
            const decompressed =
              compression === 1
                ? zlib.gunzipSync(payload)
                : compression === 2
                  ? zlib.inflateSync(payload)
                  : payload;

            const { parsed } = await nbt.parse(decompressed);
            const root = nbt.simplify(parsed) as Record<string, unknown>;
            const rawSections = (
              Array.isArray(root.sections)
                ? root.sections
                : Array.isArray((root.Level as Record<string, unknown> | undefined)?.Sections)
                  ? ((root.Level as Record<string, unknown>).Sections as unknown[])
                  : []
            ) as Array<Record<string, unknown>>;

            const sections: ParsedSection[] = [];
            for (const sec of rawSections) {
              const secY = typeof sec.Y === 'number' ? sec.Y : 0;
              const bs = sec.block_states as { palette?: unknown[]; data?: unknown[] } | undefined;
              const rawPalette = bs?.palette ?? (sec.Palette as unknown[] | undefined);
              if (!Array.isArray(rawPalette) || rawPalette.length === 0) continue;

              const palette = rawPalette.map(extractPaletteBlockName);
              if (palette.every(isTransparentAir)) continue;

              const rawData = bs?.data ?? (sec.BlockStates as unknown[] | undefined);
              let data: bigint[] | null = null;
              let bitsPerEntry = 4;
              let entriesPerLong = 16;
              let mask = 0xfn;

              if (palette.length > 1 && Array.isArray(rawData) && rawData.length > 0) {
                bitsPerEntry = Math.max(4, Math.ceil(Math.log2(palette.length)));
                entriesPerLong = Math.floor(64 / bitsPerEntry);
                mask = (1n << BigInt(bitsPerEntry)) - 1n;
                data = rawData.map(toBigInt64);
              }

              sections.push({ y: secY, palette, data, bitsPerEntry, entriesPerLong, mask });
            }

            sections.sort((a, b) => b.y - a.y);

            if (sections.length > 0) {
              decodedPerBlock = true;
              for (let lz = 0; lz < 16; lz++) {
                const imgY = cz * 16 + lz;
                for (let lx = 0; lx < 16; lx++) {
                  const imgX = cx * 16 + lx;
                  const flatIdx = imgY * 512 + imgX;
                  let foundColor: [number, number, number] = [82, 136, 64];
                  let foundY = -64;
                  let hit = false;

                  for (let sIdx = 0; sIdx < sections.length && !hit; sIdx++) {
                    const sec = sections[sIdx];
                    if (sec.palette.length === 1) {
                      const blk = sec.palette[0];
                      if (!isTransparentAir(blk)) {
                        foundColor = blockColor(blk);
                        foundY = sec.y * 16 + 15;
                        hit = true;
                      }
                      continue;
                    }
                    if (!sec.data) continue;

                    for (let ly = 15; ly >= 0; ly--) {
                      const blockIndex = (ly << 8) | (lz << 4) | lx;
                      const longIdx = Math.floor(blockIndex / sec.entriesPerLong);
                      if (longIdx >= sec.data.length) continue;
                      const bitOffset = BigInt((blockIndex % sec.entriesPerLong) * sec.bitsPerEntry);
                      const palIdx = Number((sec.data[longIdx] >> bitOffset) & sec.mask);
                      const blk = sec.palette[palIdx];
                      if (blk && !isTransparentAir(blk)) {
                        foundColor = blockColor(blk);
                        foundY = sec.y * 16 + ly;
                        hit = true;
                        break;
                      }
                    }
                  }

                  heights[flatIdx] = foundY;
                  baseColors[flatIdx * 3] = foundColor[0];
                  baseColors[flatIdx * 3 + 1] = foundColor[1];
                  baseColors[flatIdx * 3 + 2] = foundColor[2];
                }
              }
            }
          } catch {
            // Fall through to default chunk tint if chunk is mid-write
          }
        }

        if (!decodedPerBlock) {
          const shade = (cx + cz) % 2 === 0 ? 1.0 : 0.93;
          const cr = Math.round(82 * shade);
          const cg = Math.round(136 * shade);
          const cb = Math.round(64 * shade);
          for (let lz = 0; lz < 16; lz++) {
            for (let lx = 0; lx < 16; lx++) {
              const flatIdx = (cz * 16 + lz) * 512 + (cx * 16 + lx);
              heights[flatIdx] = 64;
              baseColors[flatIdx * 3] = cr;
              baseColors[flatIdx * 3 + 1] = cg;
              baseColors[flatIdx * 3 + 2] = cb;
            }
          }
        }
      }

      // Apply topographic north-south slope shading across the 512x512 region tile
      for (let py = 0; py < 512; py++) {
        for (let px = 0; px < 512; px++) {
          const flatIdx = py * 512 + px;
          const h = heights[flatIdx];
          if (h === -32768) continue;

          let shade = 1.0;
          if (py > 0) {
            const northH = heights[(py - 1) * 512 + px];
            if (northH !== -32768) {
              if (h > northH) shade = 1.14;
              else if (h < northH) shade = 0.84;
            }
          }

          const pIdx = flatIdx * 4;
          rgba[pIdx] = Math.min(255, Math.round(baseColors[flatIdx * 3] * shade));
          rgba[pIdx + 1] = Math.min(255, Math.round(baseColors[flatIdx * 3 + 1] * shade));
          rgba[pIdx + 2] = Math.min(255, Math.round(baseColors[flatIdx * 3 + 2] * shade));
          rgba[pIdx + 3] = 255;
        }
      }
    } finally {
      fs.closeSync(fd);
    }

    return {
      rx,
      rz,
      mtime,
      pngBase64: encodeRgbaPng(512, 512, rgba),
      chunks,
    };
  }

  async getSnapshot(profile: ServerProfile, dimension: 'overworld' | 'nether' | 'end'): Promise<MapSnapshot> {
    const [allPlayers, spawn] = await Promise.all([
      this.playerService.listPlayers(profile),
      this.readSpawnPoint(profile.directory),
    ]);

    const dimTag =
      dimension === 'nether'
        ? 'minecraft:the_nether'
        : dimension === 'end'
          ? 'minecraft:the_end'
          : 'minecraft:overworld';

    const players = allPlayers
      .filter((p) => p.dimension === dimTag || p.dimension.includes(dimension))
      .map((p) => ({
        name: p.name,
        uuid: p.uuid,
        x: p.position.x,
        y: p.position.y,
        z: p.position.z,
        dimension: p.dimension,
        online: p.online,
      }));

    // Prioritize regions closest to the online player (or spawn) so visible tiles appear immediately!
    const focus = players.find((p) => p.online) ?? players[0] ?? spawn;
    const focusRx = Math.floor(focus.x / 512);
    const focusRz = Math.floor(focus.z / 512);

    const regionDir = this.resolveRegionDir(profile.directory, dimension);
    const regions: MapRegionTile[] = [];
    const now = Date.now();
    let parsedThisCall = 0;

    if (fs.existsSync(regionDir)) {
      const parsedFiles = fs
        .readdirSync(regionDir)
        .map((file) => {
          const m = file.match(/^r\.(-?\d+)\.(-?\d+)\.mca$/);
          if (!m) return null;
          const rx = parseInt(m[1], 10);
          const rz = parseInt(m[2], 10);
          const dist = (rx - focusRx) ** 2 + (rz - focusRz) ** 2;
          return { file, rx, rz, dist };
        })
        .filter((x): x is { file: string; rx: number; rz: number; dist: number } => x !== null)
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 36);

      for (const item of parsedFiles) {
        const fullPath = path.join(regionDir, item.file);
        let stat: fs.Stats;
        try {
          stat = fs.statSync(fullPath);
        } catch {
          continue;
        }
        const cacheKey = `${profile.id}:${dimension}:${item.file}`;
        const cached = this.cache.get(cacheKey);
        const isFresh =
          cached !== undefined &&
          (cached.tile.mtime === stat.mtimeMs || now - cached.parsedAt < REGION_REPARSE_COOLDOWN_MS);

        if (isFresh && cached) {
          regions.push(cached.tile);
        } else if (parsedThisCall < MAX_NEW_REGIONS_PER_SNAPSHOT) {
          parsedThisCall++;
          try {
            const tile = await this.parseRegionDeduped(cacheKey, fullPath, item.rx, item.rz, stat.mtimeMs);
            regions.push(tile);
          } catch {
            if (cached) regions.push(cached.tile);
          }
        } else if (cached) {
          regions.push(cached.tile);
        }
      }
    }

    return {
      dimension,
      regions,
      players,
      spawn,
    };
  }
}
