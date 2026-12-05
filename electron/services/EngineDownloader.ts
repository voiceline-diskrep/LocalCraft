import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ServerEngine } from '../../src/types/server';
import { PropertiesService } from './PropertiesService';

const execFileAsync = promisify(execFile);

export function isSupportedMcVersion(version: string): boolean {
  const m = version.match(/^(\d+)\.(\d+)(?:\.(\d+))?$/);
  if (!m) return false;
  const major = parseInt(m[1], 10);
  const minor = parseInt(m[2], 10);
  const patch = parseInt(m[3] || '0', 10);
  if (major >= 26) return true;
  return major === 1 && (minor > 16 || (minor === 16 && patch >= 5));
}

async function downloadFile(
  url: string,
  destPath: string,
  label: string,
  onProgress?: (label: string, percent: number) => void
): Promise<void> {
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`Download failed (${res.status}) for ${url}`);
  }
  const total = Number(res.headers.get('content-length') || 0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.length;
      if (total > 0) {
        onProgress?.(label, Math.min(95, Math.round((received / total) * 95)));
      }
    }
  }
  fs.writeFileSync(destPath, Buffer.concat(chunks));
}

export class EngineDownloader {
  async listVersions(engine: ServerEngine): Promise<string[]> {
    if (engine === 'vanilla') {
      const res = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
      const data = (await res.json()) as { versions: Array<{ id: string; type: string }> };
      return data.versions
        .filter((v) => v.type === 'release' && isSupportedMcVersion(v.id))
        .map((v) => v.id);
    }

    if (engine === 'paper') {
      const res = await fetch('https://api.papermc.io/v2/projects/paper');
      const data = (await res.json()) as { versions: string[] };
      return data.versions.filter(isSupportedMcVersion).reverse();
    }

    if (engine === 'fabric') {
      const res = await fetch('https://meta.fabricmc.net/v2/versions/game');
      const data = (await res.json()) as Array<{ version: string; stable: boolean }>;
      return data.filter((v) => v.stable && isSupportedMcVersion(v.version)).map((v) => v.version);
    }

    // forge
    const res = await fetch('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json');
    const data = (await res.json()) as { promos: Record<string, string> };
    const versions = new Set<string>();
    for (const key of Object.keys(data.promos)) {
      const mc = key.replace(/-(latest|recommended)$/, '');
      if (isSupportedMcVersion(mc)) versions.add(mc);
    }
    return Array.from(versions).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }

  async setupServer(params: {
    serverDir: string;
    engine: ServerEngine;
    mcVersion: string;
    javaPath: string;
    port: number;
    rconPort: number;
    rconPassword: string;
    crackedMode: boolean;
    eulaAccepted: boolean;
    onProgress?: (label: string, percent: number) => void;
  }): Promise<{ forgeVersion?: string }> {
    const {
      serverDir,
      engine,
      mcVersion,
      javaPath,
      port,
      rconPort,
      rconPassword,
      crackedMode,
      eulaAccepted,
      onProgress,
    } = params;

    fs.mkdirSync(serverDir, { recursive: true });
    let forgeVersion: string | undefined;

    if (engine === 'vanilla') {
      onProgress?.(`Fetching Mojang manifest for ${mcVersion}...`, 10);
      const manifestRes = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
      const manifest = (await manifestRes.json()) as { versions: Array<{ id: string; url: string }> };
      const entry = manifest.versions.find((v) => v.id === mcVersion);
      if (!entry) throw new Error(`Vanilla version ${mcVersion} not found`);

      const versionMetaRes = await fetch(entry.url);
      const versionMeta = (await versionMetaRes.json()) as {
        downloads: { server?: { url: string } };
      };
      const serverUrl = versionMeta.downloads.server?.url;
      if (!serverUrl) throw new Error(`No server download for Vanilla ${mcVersion}`);

      await downloadFile(serverUrl, path.join(serverDir, 'server.jar'), `Downloading Vanilla ${mcVersion}...`, onProgress);
    } else if (engine === 'paper') {
      onProgress?.(`Fetching PaperMC build for ${mcVersion}...`, 10);
      const buildsRes = await fetch(`https://api.papermc.io/v2/projects/paper/versions/${mcVersion}`);
      const buildsData = (await buildsRes.json()) as { builds: number[] };
      const latestBuild = buildsData.builds[buildsData.builds.length - 1];
      if (!latestBuild) throw new Error(`No Paper builds found for ${mcVersion}`);

      const dlUrl = `https://api.papermc.io/v2/projects/paper/versions/${mcVersion}/builds/${latestBuild}/downloads/paper-${mcVersion}-${latestBuild}.jar`;
      await downloadFile(dlUrl, path.join(serverDir, 'server.jar'), `Downloading Paper ${mcVersion} (#${latestBuild})...`, onProgress);
      fs.mkdirSync(path.join(serverDir, 'plugins'), { recursive: true });
    } else if (engine === 'forge') {
      onProgress?.(`Fetching Forge build for ${mcVersion}...`, 10);
      const promosRes = await fetch('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json');
      const promosData = (await promosRes.json()) as { promos: Record<string, string> };
      forgeVersion = promosData.promos[`${mcVersion}-recommended`] || promosData.promos[`${mcVersion}-latest`];
      if (!forgeVersion) throw new Error(`No Forge build found for ${mcVersion}`);

      const fullVer = `${mcVersion}-${forgeVersion}`;
      const installerUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${fullVer}/forge-${fullVer}-installer.jar`;
      const installerPath = path.join(serverDir, 'forge-installer.jar');

      await downloadFile(installerUrl, installerPath, `Downloading Forge ${fullVer} installer...`, onProgress);
      onProgress?.(`Running Forge installer (this takes ~30s)...`, 75);

      await execFileAsync(javaPath, ['-jar', installerPath, '--installServer'], {
        cwd: serverDir,
        timeout: 240_000,
      });
      if (fs.existsSync(installerPath)) {
        fs.unlinkSync(installerPath);
      }
      fs.mkdirSync(path.join(serverDir, 'mods'), { recursive: true });
    } else if (engine === 'fabric') {
      onProgress?.(`Fetching Fabric loader for ${mcVersion}...`, 15);
      const [loadersRes, installersRes] = await Promise.all([
        fetch('https://meta.fabricmc.net/v2/versions/loader'),
        fetch('https://meta.fabricmc.net/v2/versions/installer'),
      ]);
      const loaders = (await loadersRes.json()) as Array<{ version: string; stable: boolean }>;
      const installers = (await installersRes.json()) as Array<{ version: string; stable: boolean }>;
      const loaderVer = (loaders.find((l) => l.stable) ?? loaders[0])?.version;
      const installerVer = (installers.find((i) => i.stable) ?? installers[0])?.version;
      if (!loaderVer || !installerVer) {
        throw new Error('Could not resolve Fabric loader or installer version.');
      }

      const fabricUrl = `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVer)}/${encodeURIComponent(installerVer)}/server/jar`;
      await downloadFile(
        fabricUrl,
        path.join(serverDir, 'server.jar'),
        `Downloading Fabric ${mcVersion} (${loaderVer})...`,
        onProgress
      );
      fs.mkdirSync(path.join(serverDir, 'mods'), { recursive: true });
    }

    // Write EULA
    fs.writeFileSync(
      path.join(serverDir, 'eula.txt'),
      `# Generated by LocalCraft\neula=${eulaAccepted ? 'true' : 'false'}\n`,
      'utf-8'
    );

    // Write initial server.properties with localhost RCON enabled
    const propsService = new PropertiesService();
    const initialProps: Record<string, string> = {
      'server-port': String(port),
      'online-mode': crackedMode ? 'false' : 'true',
      'enable-rcon': 'true',
      'rcon.port': String(rconPort),
      'rcon.password': rconPassword,
      'motd': `LocalCraft ${engine.toUpperCase()} ${mcVersion}`,
      'max-players': '20',
      'difficulty': 'normal',
      'gamemode': 'survival',
      'pvp': 'true',
      'white-list': 'false',
      'view-distance': '10',
      'simulation-distance': '10',
    };
    propsService.save(serverDir, initialProps);

    onProgress?.('Server files ready!', 100);
    return { forgeVersion };
  }
}
