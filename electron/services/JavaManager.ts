import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import AdmZip from 'adm-zip';
import type { JavaInstallation } from '../../src/types/server';

const execFileAsync = promisify(execFile);

export function getRequiredJavaMajor(mcVersion: string): number {
  const parts = mcVersion.split('.').map((n) => parseInt(n, 10));
  const major = parts[0] || 1;
  const minor = parts[1] || 20;
  const patch = parts[2] || 0;

  if (major >= 26) return 25;
  if (major === 1) {
    if (minor <= 16) return 8;
    if (minor < 20 || (minor === 20 && patch < 5)) return 17;
  }
  return 21;
}

function parseJavaVersionOutput(output: string): { majorVersion: number; versionString: string } | null {
  const match = output.match(/version "([^"]+)"/);
  if (!match) return null;
  const versionString = match[1];
  const segments = versionString.split(/[._+-]/);
  let major = parseInt(segments[0], 10);
  if (major === 1 && segments.length > 1) {
    major = parseInt(segments[1], 10);
  }
  if (Number.isNaN(major)) return null;
  return { majorVersion: major, versionString };
}

export class JavaManager {
  constructor(private readonly runtimesDir: string) {
    fs.mkdirSync(this.runtimesDir, { recursive: true });
  }

  public async probeJavaExe(javaExe: string, source: 'system' | 'localcraft' = 'system'): Promise<JavaInstallation | null> {
    if (!fs.existsSync(javaExe)) return null;
    try {
      const { stderr, stdout } = await execFileAsync(javaExe, ['-version'], { timeout: 5000 });
      const parsed = parseJavaVersionOutput(stderr || stdout);
      if (!parsed) return null;
      return {
        majorVersion: parsed.majorVersion,
        versionString: parsed.versionString,
        path: javaExe,
        source,
      };
    } catch {
      return null;
    }
  }

  async detectJavaInstallations(): Promise<JavaInstallation[]> {
    const candidates = new Map<string, 'system' | 'localcraft'>();

    // 1. LocalCraft managed runtimes
    if (fs.existsSync(this.runtimesDir)) {
      for (const entry of fs.readdirSync(this.runtimesDir)) {
        const sub = path.join(this.runtimesDir, entry);
        if (!fs.statSync(sub).isDirectory()) continue;
        const direct = path.join(sub, 'bin', 'java.exe');
        if (fs.existsSync(direct)) {
          candidates.set(path.normalize(direct), 'localcraft');
        } else {
          // Adoptium zip extracts to jdk-xx-jre/bin/java.exe
          for (const inner of fs.readdirSync(sub)) {
            const nested = path.join(sub, inner, 'bin', 'java.exe');
            if (fs.existsSync(nested)) candidates.set(path.normalize(nested), 'localcraft');
          }
        }
      }
    }

    // 2. Common Windows JDK/JRE directories
    const programDirs = [
      'C:\\Program Files\\Eclipse Adoptium',
      'C:\\Program Files\\Java',
      'C:\\Program Files\\Microsoft',
      'C:\\Program Files\\Zulu',
    ];
    for (const root of programDirs) {
      if (!fs.existsSync(root)) continue;
      for (const entry of fs.readdirSync(root)) {
        const exe = path.join(root, entry, 'bin', 'java.exe');
        if (fs.existsSync(exe)) candidates.set(path.normalize(exe), 'system');
      }
    }

    // 3. JAVA_HOME & PATH
    if (process.env.JAVA_HOME) {
      candidates.set(path.normalize(path.join(process.env.JAVA_HOME, 'bin', 'java.exe')), 'system');
    }
    try {
      const { stdout } = await execFileAsync('where.exe', ['java'], { timeout: 4000 });
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && fs.existsSync(trimmed)) {
          candidates.set(path.normalize(trimmed), 'system');
        }
      }
    } catch {
      // ignore if not in PATH
    }

    const results: JavaInstallation[] = [];
    for (const [exe, source] of candidates.entries()) {
      const info = await this.probeJavaExe(exe, source);
      if (info) results.push(info);
    }

    return results.sort((a, b) => b.majorVersion - a.majorVersion);
  }

  async resolveOrInstallJava(
    mcVersion: string,
    onProgress?: (label: string, percent: number) => void
  ): Promise<JavaInstallation> {
    const requiredMajor = getRequiredJavaMajor(mcVersion);
    const installed = await this.detectJavaInstallations();

    // Prefer exact major match, or >= required for modern MC (not Java 25 for 1.16.5/1.20.1 Forge)
    const exact = installed.find((j) => j.majorVersion === requiredMajor);
    if (exact) return exact;

    if (requiredMajor >= 21) {
      const newer = installed.find((j) => j.majorVersion >= requiredMajor);
      if (newer) return newer;
    }

    return this.installJava(requiredMajor, onProgress);
  }

  async installJava(
    majorVersion: number,
    onProgress?: (label: string, percent: number) => void
  ): Promise<JavaInstallation> {
    const url = `https://api.adoptium.net/v3/binary/latest/${majorVersion}/ga/windows/x64/jre/hotspot/normal/eclipse`;
    const targetDir = path.join(this.runtimesDir, `temurin-${majorVersion}`);
    const zipPath = path.join(this.runtimesDir, `temurin-${majorVersion}.zip`);

    onProgress?.(`Downloading Java ${majorVersion} (Temurin JRE)...`, 5);
    const response = await fetch(url);
    if (!response.ok || !response.body) {
      throw new Error(`Failed to download Java ${majorVersion}: HTTP ${response.status}`);
    }

    const total = Number(response.headers.get('content-length') || 0);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.length;
        if (total > 0) {
          onProgress?.(`Downloading Java ${majorVersion}...`, Math.min(85, Math.round((received / total) * 85)));
        }
      }
    }

    fs.writeFileSync(zipPath, Buffer.concat(chunks));
    onProgress?.(`Extracting Java ${majorVersion}...`, 90);

    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    fs.mkdirSync(targetDir, { recursive: true });

    const zip = new AdmZip(zipPath);
    zip.extractAllTo(targetDir, true);
    fs.unlinkSync(zipPath);

    onProgress?.(`Java ${majorVersion} ready!`, 100);

    const detected = await this.detectJavaInstallations();
    const match = detected.find((j) => j.majorVersion === majorVersion && j.source === 'localcraft');
    if (!match) {
      throw new Error(`Java ${majorVersion} extracted, but java.exe was not found.`);
    }
    return match;
  }
}
