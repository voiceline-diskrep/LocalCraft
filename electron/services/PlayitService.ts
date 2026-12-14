import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { promisify } from 'node:util';
import type { PlayitStatus } from '../../src/types/server';

const execFileAsync = promisify(execFile);

export class PlayitService {
  private readonly playitDir: string;
  private readonly managedExe: string;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private state: PlayitStatus['state'] = 'stopped';
  private claimUrl: string | null = null;
  private detectedAddress: string | null = null;
  private logs: string[] = [];

  constructor(runtimesDir: string) {
    this.playitDir = path.join(runtimesDir, 'playit');
    fs.mkdirSync(this.playitDir, { recursive: true });
    this.managedExe = path.join(this.playitDir, 'playit.exe');
  }

  async findExecutable(): Promise<string | null> {
    // Prefer system-installed playit_gg (which integrates with the Windows playitd service)
    const programFilesExe = 'C:\\Program Files\\playit_gg\\bin\\playit.exe';
    if (fs.existsSync(programFilesExe)) return programFilesExe;
    if (fs.existsSync(this.managedExe)) return this.managedExe;
    try {
      const { stdout } = await execFileAsync('where.exe', ['playit'], { timeout: 3000 });
      const first = stdout.split(/\r?\n/)[0]?.trim();
      if (first && fs.existsSync(first)) return first;
    } catch {
      // not on PATH
    }
    return null;
  }

  private async probeDaemonStatus(exe: string): Promise<{
    hasDaemon: boolean;
    daemonRunning: boolean;
    secretConfigured: boolean;
    raw: string;
  }> {
    try {
      const { stdout, stderr } = await execFileAsync(exe, ['status'], { timeout: 4000 });
      const raw = `${stdout}\n${stderr}`.trim();
      if (/not installed/i.test(raw) || /reinstall playit/i.test(raw)) {
        return { hasDaemon: false, daemonRunning: false, secretConfigured: false, raw };
      }
      const daemonRunning = /Phase:\s*running/i.test(raw);
      const secretConfigured = /Secret configured:\s*true/i.test(raw);
      return { hasDaemon: true, daemonRunning, secretConfigured, raw };
    } catch {
      return { hasDaemon: false, daemonRunning: false, secretConfigured: false, raw: '' };
    }
  }

  async getStatus(): Promise<PlayitStatus> {
    const exe = await this.findExecutable();
    if (!exe) {
      return {
        installed: false,
        running: false,
        state: 'stopped',
        claimUrl: null,
        detectedAddress: null,
        logs: [...this.logs],
      };
    }

    const daemon = await this.probeDaemonStatus(exe);
    if (daemon.daemonRunning) {
      // Auto-attach stdout reader once if not already attached
      if (!this.proc) {
        this.attachToDaemon(exe);
      }
      if (daemon.secretConfigured && this.state !== 'needs_claim') {
        this.state = 'connected';
      } else if (!daemon.secretConfigured && this.state === 'stopped') {
        this.state = 'needs_claim';
      }
    } else if (!this.proc) {
      this.state = 'stopped';
    }

    return {
      installed: true,
      running: daemon.daemonRunning || this.proc !== null,
      state: this.state,
      claimUrl: this.claimUrl,
      detectedAddress: this.detectedAddress,
      logs: [...this.logs],
    };
  }

  private pushLog(line: string): void {
    const clean = line.replace(/\x1b\[[0-9;]*m/g, '').trim();
    if (!clean) return;
    this.logs.push(clean);
    if (this.logs.length > 100) this.logs.shift();

    const claimMatch = clean.match(/https:\/\/playit\.gg\/claim\/[A-Za-z0-9_-]+/);
    if (claimMatch) {
      this.claimUrl = claimMatch[0];
      this.state = 'needs_claim';
    }

    const addrMatch = clean.match(/([a-z0-9-]+\.(?:gl\.joinmc\.link|joinmc\.link|gl\.at\.ply\.gg|at\.ply\.gg)(?::\d+)?)/i);
    if (addrMatch) {
      this.detectedAddress = addrMatch[1];
      this.state = 'connected';
      this.claimUrl = null;
    }

    if (
      clean.toLowerCase().includes('tunnel running') ||
      clean.toLowerCase().includes('tunnels registered') ||
      clean.toLowerCase().includes('connected to')
    ) {
      this.state = 'connected';
      this.claimUrl = null;
    }
  }

  private attachToDaemon(exe: string): void {
    if (this.proc) return;
    this.pushLog(`Attaching to playitd service (${path.basename(exe)} attach --stdout)...`);
    const child = spawn(exe, ['attach', '--stdout'], {
      cwd: this.playitDir,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = child;

    const handleData = (buf: Buffer) => {
      for (const line of buf.toString('utf-8').split(/\r?\n/)) {
        this.pushLog(line);
      }
    };
    child.stdout.on('data', handleData);
    child.stderr.on('data', handleData);
    child.on('exit', () => {
      this.proc = null;
    });
  }

  async downloadAgent(onProgress?: (label: string, percent: number) => void): Promise<string> {
    onProgress?.('Fetching latest playit.gg release...', 10);
    const res = await fetch('https://api.github.com/repos/playit-cloud/playit-agent/releases/latest', {
      headers: { 'User-Agent': 'LocalCraft/1.0.3' },
    });
    if (!res.ok) throw new Error(`GitHub API error (${res.status})`);
    const release = (await res.json()) as {
      assets?: Array<{ name: string; browser_download_url: string }>;
    };
    const asset =
      release.assets?.find((a) => a.name === 'playit-windows-x86_64-signed.exe') ??
      release.assets?.find((a) => a.name === 'playit-windows-x86_64.exe');
    if (!asset) throw new Error('Could not find Windows x64 playit.exe in latest release.');

    onProgress?.('Downloading playit.gg agent...', 30);
    const dl = await fetch(asset.browser_download_url);
    if (!dl.ok || !dl.body) throw new Error(`Download failed (${dl.status})`);

    const total = Number(dl.headers.get('content-length') || 0);
    const reader = dl.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.length;
        if (total > 0) {
          onProgress?.('Downloading playit.gg agent...', Math.min(95, 30 + Math.round((received / total) * 65)));
        }
      }
    }

    fs.writeFileSync(this.managedExe, Buffer.concat(chunks));
    onProgress?.('playit.gg agent ready', 100);
    return this.managedExe;
  }

  async start(onProgress?: (label: string, percent: number) => void): Promise<PlayitStatus> {
    let exe = await this.findExecutable();
    if (!exe) {
      exe = await this.downloadAgent(onProgress);
    }

    this.logs = [];
    this.claimUrl = null;
    this.state = 'starting';

    const daemon = await this.probeDaemonStatus(exe);
    if (daemon.hasDaemon) {
      if (!daemon.daemonRunning) {
        this.pushLog('Starting playitd Windows service...');
        try {
          await execFileAsync(exe, ['start'], { timeout: 10_000 });
        } catch (err) {
          this.pushLog(`Service start note: ${String(err)}`);
        }
      } else {
        this.pushLog('playitd service is already running.');
      }
      this.attachToDaemon(exe);
      return this.getStatus();
    }

    // Fallback: standalone playit.exe without playitd service
    this.pushLog(`Starting ${path.basename(exe)} --stdout...`);
    const child = spawn(exe, ['--stdout'], {
      cwd: this.playitDir,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = child;

    const handleData = (buf: Buffer) => {
      for (const line of buf.toString('utf-8').split(/\r?\n/)) {
        this.pushLog(line);
      }
    };

    child.stdout.on('data', handleData);
    child.stderr.on('data', handleData);
    child.on('exit', (code) => {
      this.proc = null;
      this.state = 'stopped';
      this.pushLog(`playit.gg exited (code ${code ?? 0}).`);
    });

    return this.getStatus();
  }

  stop(): void {
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
    this.state = 'stopped';
  }
}
