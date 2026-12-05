import fs from 'node:fs';
import path from 'node:path';
import type { AddonEntry, ModrinthProject, ServerEngine, ServerProfile } from '../../src/types/server';

export class AddonService {
  private getTargetFolder(profile: ServerProfile): { dir: string; type: 'plugin' | 'mod' } {
    if (profile.engine === 'forge' || profile.engine === 'fabric') {
      const dir = path.join(profile.directory, 'mods');
      fs.mkdirSync(dir, { recursive: true });
      return { dir, type: 'mod' };
    }
    const dir = path.join(profile.directory, 'plugins');
    fs.mkdirSync(dir, { recursive: true });
    return { dir, type: 'plugin' };
  }

  listAddons(profile: ServerProfile): AddonEntry[] {
    if (profile.engine === 'vanilla') return [];
    const { dir, type } = this.getTargetFolder(profile);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jar') || f.endsWith('.jar.disabled'));
    return files
      .map((fileName) => {
        const stat = fs.statSync(path.join(dir, fileName));
        const enabled = !fileName.endsWith('.disabled');
        const name = fileName.replace(/\.jar(\.disabled)?$/, '');
        return {
          fileName,
          name,
          enabled,
          sizeBytes: stat.size,
          type,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  toggleAddon(profile: ServerProfile, fileName: string): AddonEntry[] {
    const { dir } = this.getTargetFolder(profile);
    const full = path.join(dir, fileName);
    if (!fs.existsSync(full)) return this.listAddons(profile);
    const nextName = fileName.endsWith('.disabled')
      ? fileName.replace(/\.disabled$/, '')
      : `${fileName}.disabled`;
    fs.renameSync(full, path.join(dir, nextName));
    return this.listAddons(profile);
  }

  deleteAddon(profile: ServerProfile, fileName: string): AddonEntry[] {
    const { dir } = this.getTargetFolder(profile);
    const full = path.join(dir, fileName);
    if (fs.existsSync(full)) fs.unlinkSync(full);
    return this.listAddons(profile);
  }

  importLocalFile(profile: ServerProfile, sourcePath: string): AddonEntry[] {
    const { dir } = this.getTargetFolder(profile);
    const dest = path.join(dir, path.basename(sourcePath));
    fs.copyFileSync(sourcePath, dest);
    return this.listAddons(profile);
  }

  async searchModrinth(query: string, engine: ServerEngine, mcVersion: string): Promise<ModrinthProject[]> {
    const loader = engine === 'fabric' ? 'fabric' : engine === 'forge' ? 'forge' : 'paper';
    const facets = JSON.stringify([[`categories:${loader}`], [`versions:${mcVersion}`]]);
    const url = `https://api.modrinth.com/v2/search?query=${encodeURIComponent(query)}&facets=${encodeURIComponent(facets)}&limit=12`;
    const res = await fetch(url, { headers: { 'User-Agent': 'LocalCraft/1.0.2' } });
    if (!res.ok) return [];
    const data = (await res.json()) as { hits: ModrinthProject[] };
    return data.hits ?? [];
  }

  async installFromModrinth(profile: ServerProfile, projectId: string): Promise<AddonEntry[]> {
    const loader = profile.engine === 'fabric' ? 'fabric' : profile.engine === 'forge' ? 'forge' : 'paper';
    const url = `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version?loaders=${encodeURIComponent(JSON.stringify([loader]))}&game_versions=${encodeURIComponent(JSON.stringify([profile.mcVersion]))}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'LocalCraft/1.0.0' } });
    let versions = (await res.json()) as Array<{ files: Array<{ url: string; filename: string; primary: boolean }> }>;

    if (!Array.isArray(versions) || versions.length === 0) {
      // Fallback: fetch latest compatible loader version without strict MC patch filter
      const fallbackRes = await fetch(
        `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version?loaders=${encodeURIComponent(JSON.stringify([loader]))}`,
        { headers: { 'User-Agent': 'LocalCraft/1.0.0' } }
      );
      versions = (await fallbackRes.json()) as typeof versions;
    }

    const file = versions?.[0]?.files?.find((f) => f.primary) ?? versions?.[0]?.files?.[0];
    if (!file) {
      throw new Error('No compatible JAR file found on Modrinth for this version.');
    }

    const dlRes = await fetch(file.url);
    if (!dlRes.ok) throw new Error(`Failed to download ${file.filename}`);
    const buf = Buffer.from(await dlRes.arrayBuffer());
    const { dir } = this.getTargetFolder(profile);
    fs.writeFileSync(path.join(dir, file.filename), buf);
    return this.listAddons(profile);
  }
}
