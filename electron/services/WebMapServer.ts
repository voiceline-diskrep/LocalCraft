import http from 'node:http';
import type { ConfigStore } from './ConfigStore';
import type { MapService } from './MapService';

const WEB_MAP_HTML = (serverId: string, serverName: string, requiresPin: boolean) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LocalCraft Live Map — ${serverName}</title>
  <style>
    body { margin:0; background:#0e1116; color:#e2e8f0; font-family:system-ui,sans-serif; overflow:hidden; }
    header { height:48px; background:#161b22; border-bottom:1px solid #2b3340; display:flex; align-items:center; justify-content:space-between; padding:0 16px; }
    .controls { display:flex; gap:8px; align-items:center; }
    button { background:#1c222b; color:#e2e8f0; border:1px solid #2b3340; padding:6px 12px; border-radius:6px; cursor:pointer; }
    button.active { background:#2ea043; border-color:#52c41a; color:#fff; }
    canvas { display:block; width:100vw; height:calc(100vh - 48px); cursor:grab; }
    #pinGate { position:fixed; inset:0; background:rgba(14,17,22,0.96); display:flex; align-items:center; justify-content:center; z-index:20; }
    #pinBox { background:#161b22; border:1px solid #2b3340; padding:24px; border-radius:12px; text-align:center; }
    input { background:#0e1116; border:1px solid #2b3340; color:#fff; padding:8px 12px; border-radius:6px; margin-right:8px; }
  </style>
</head>
<body>
  <header>
    <div><strong>LocalCraft Live Map</strong> — ${serverName}</div>
    <div class="controls">
      <button onclick="setDim('overworld')" id="btn-overworld" class="active">Overworld</button>
      <button onclick="setDim('nether')" id="btn-nether">Nether</button>
      <button onclick="setDim('end')" id="btn-end">The End</button>
      <span id="coords" style="font-family:monospace;font-size:12px;color:#94a3b8;margin-left:8px;">X: 0, Z: 0</span>
    </div>
  </header>
  ${
    requiresPin
      ? `<div id="pinGate"><div id="pinBox"><h3>Enter Map PIN</h3><input id="pinInput" type="password" placeholder="PIN" /><button onclick="unlock()">Open Map</button></div></div>`
      : ''
  }
  <canvas id="map"></canvas>
  <script>
    const serverId = ${JSON.stringify(serverId)};
    let pin = '';
    let dim = 'overworld';
    let camX = 0, camZ = 0, zoom = 1;
    let snapshot = null;
    const tileImages = new Map();
    const canvas = document.getElementById('map');
    const ctx = canvas.getContext('2d');

    function unlock() {
      pin = document.getElementById('pinInput').value;
      document.getElementById('pinGate').style.display = 'none';
      fetchMap();
    }
    function setDim(d) {
      dim = d;
      ['overworld','nether','end'].forEach(k => document.getElementById('btn-'+k).classList.toggle('active', k===d));
      fetchMap();
    }
    async function fetchMap() {
      const res = await fetch('/api/map/' + encodeURIComponent(serverId) + '?dim=' + dim + '&pin=' + encodeURIComponent(pin));
      if (!res.ok) return;
      snapshot = await res.json();
      for (const r of snapshot.regions) {
        const key = dim + ':' + r.rx + ':' + r.rz + ':' + r.mtime;
        if (!tileImages.has(key)) {
          const img = new Image();
          img.src = 'data:image/png;base64,' + r.pngBase64;
          tileImages.set(key, img);
        }
      }
      draw();
    }
    function draw() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight - 48;
      ctx.fillStyle = '#0e1116';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (!snapshot) return;
      ctx.save();
      ctx.translate(canvas.width/2 + camX, canvas.height/2 + camZ);
      ctx.scale(zoom, zoom);
      ctx.imageSmoothingEnabled = false;
      for (const r of snapshot.regions) {
        const key = dim + ':' + r.rx + ':' + r.rz + ':' + r.mtime;
        const img = tileImages.get(key);
        if (img && img.complete) ctx.drawImage(img, r.rx * 512, r.rz * 512);
      }
      for (const p of snapshot.players) {
        ctx.fillStyle = p.online ? '#52c41a' : '#94a3b8';
        ctx.beginPath();
        ctx.arc(p.x, p.z, 5 / zoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = (12 / zoom) + 'px sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(p.name, p.x + 7/zoom, p.z + 4/zoom);
      }
      ctx.restore();
    }
    let dragging = false, lx = 0, ly = 0;
    canvas.addEventListener('mousedown', e => { dragging = true; lx = e.clientX; ly = e.clientY; });
    window.addEventListener('mouseup', () => dragging = false);
    window.addEventListener('mousemove', e => {
      if (dragging) { camX += e.clientX - lx; camZ += e.clientY - ly; lx = e.clientX; ly = e.clientY; draw(); }
      const wx = Math.round((e.clientX - canvas.width/2 - camX) / zoom);
      const wz = Math.round((e.clientY - 48 - canvas.height/2 - camZ) / zoom);
      document.getElementById('coords').textContent = 'X: ' + wx + ', Z: ' + wz;
    });
    canvas.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.max(0.15, Math.min(8, zoom * (e.deltaY < 0 ? 1.15 : 0.87))); draw(); });
    window.addEventListener('resize', draw);
    ${requiresPin ? '' : 'fetchMap();'}
    setInterval(() => { if (!${requiresPin} || pin) fetchMap(); }, 4000);
  </script>
</body>
</html>`;

export class WebMapServer {
  private server: http.Server | null = null;
  private currentPort = 8123;

  constructor(
    private readonly configStore: ConfigStore,
    private readonly mapService: MapService
  ) {}

  isRunning(): boolean {
    return this.server !== null;
  }

  getPort(): number {
    return this.currentPort;
  }

  start(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.stop();
      const srv = http.createServer(async (req, res) => {
        try {
          const url = new URL(req.url || '/', `http://localhost:${port}`);
          const net = this.configStore.getConfig().network;

          // Route: /api/map/<serverId>
          if (url.pathname.startsWith('/api/map/')) {
            const serverId = decodeURIComponent(url.pathname.slice('/api/map/'.length));
            if (net.webMapPin && url.searchParams.get('pin') !== net.webMapPin) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Invalid PIN' }));
              return;
            }
            const profile = this.configStore.getServer(serverId);
            if (!profile) {
              res.writeHead(404);
              res.end('Server not found');
              return;
            }
            const dim = (url.searchParams.get('dim') as 'overworld' | 'nether' | 'end') || 'overworld';
            const snapshot = await this.mapService.getSnapshot(profile, dim);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(snapshot));
            return;
          }

          // Route: /map/<serverId>
          if (url.pathname.startsWith('/map/')) {
            const serverId = decodeURIComponent(url.pathname.slice('/map/'.length));
            const profile = this.configStore.getServer(serverId);
            if (!profile) {
              res.writeHead(404);
              res.end('Server not found');
              return;
            }
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(WEB_MAP_HTML(profile.id, profile.name, Boolean(net.webMapPin)));
            return;
          }

          // Root index listing available servers
          const servers = this.configStore.getServers();
          const links = servers
            .map((s) => `<li><a href="/map/${encodeURIComponent(s.id)}">${s.name} (${s.engine} ${s.mcVersion})</a></li>`)
            .join('');
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<html><body style="background:#0e1116;color:#fff;font-family:sans-serif;padding:24px;"><h2>LocalCraft Live Maps</h2><ul>${links}</ul></body></html>`);
        } catch (err) {
          res.writeHead(500);
          res.end(String(err));
        }
      });

      srv.on('error', reject);
      srv.listen(port, '0.0.0.0', () => {
        this.server = srv;
        this.currentPort = port;
        resolve();
      });
    });
  }

  stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }
}
