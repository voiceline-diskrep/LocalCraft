import fs from 'node:fs';
import path from 'node:path';

export class PropertiesService {
  getPath(serverDir: string): string {
    return path.join(serverDir, 'server.properties');
  }

  read(serverDir: string): Record<string, string> {
    const filePath = this.getPath(serverDir);
    if (!fs.existsSync(filePath)) return {};
    const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/);
    const result: Record<string, string> = {};
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      result[key] = val;
    }
    return result;
  }

  save(serverDir: string, updates: Record<string, string>): void {
    const filePath = this.getPath(serverDir);
    const existingLines = fs.existsSync(filePath)
      ? fs.readFileSync(filePath, 'utf-8').split(/\r?\n/)
      : ['#Minecraft server properties', '#Managed by LocalCraft'];

    const remaining = new Map(Object.entries(updates));
    const output: string[] = [];

    for (const line of existingLines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        output.push(line);
        continue;
      }
      const eq = trimmed.indexOf('=');
      if (eq === -1) {
        output.push(line);
        continue;
      }
      const key = trimmed.slice(0, eq).trim();
      if (remaining.has(key)) {
        output.push(`${key}=${remaining.get(key)}`);
        remaining.delete(key);
      } else {
        output.push(line);
      }
    }

    for (const [key, val] of remaining.entries()) {
      output.push(`${key}=${val}`);
    }

    fs.writeFileSync(filePath, output.join('\n') + '\n', 'utf-8');
  }
}
