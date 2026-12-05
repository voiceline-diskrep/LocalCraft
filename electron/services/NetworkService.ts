import os from 'node:os';
import net from 'node:net';
import dgram from 'node:dgram';
import type { ConfigStore } from './ConfigStore';

export class NetworkService {
  constructor(private readonly configStore: ConfigStore) {}

  getLocalIp(): string {
    const nets = os.networkInterfaces();
    for (const ifaceList of Object.values(nets)) {
      if (!ifaceList) continue;
      for (const iface of ifaceList) {
        if (iface.family === 'IPv4' && !iface.internal) {
          return iface.address;
        }
      }
    }
    return '127.0.0.1';
  }

  async getPublicIp(): Promise<string | null> {
    try {
      const res = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(4000) });
      const data = (await res.json()) as { ip?: string };
      return data.ip ?? null;
    } catch {
      return null;
    }
  }

  async syncDuckDns(): Promise<{ ok: boolean; message: string; publicIp?: string }> {
    const { duckDnsDomain, duckDnsToken } = this.configStore.getConfig().network;
    if (!duckDnsDomain.trim() || !duckDnsToken.trim()) {
      return { ok: false, message: 'Enter your DuckDNS subdomain and token first.' };
    }

    const cleanDomain = duckDnsDomain.trim().replace(/\.duckdns\.org$/i, '');
    const publicIp = (await this.getPublicIp()) || '';
    const url = `https://www.duckdns.org/update?domains=${encodeURIComponent(cleanDomain)}&token=${encodeURIComponent(duckDnsToken.trim())}&ip=${encodeURIComponent(publicIp)}`;

    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      const body = (await res.text()).trim();
      if (body === 'OK') {
        return {
          ok: true,
          message: `DuckDNS updated: ${cleanDomain}.duckdns.org -> ${publicIp || 'auto-detected IP'}`,
          publicIp: publicIp || undefined,
        };
      }
      return { ok: false, message: `DuckDNS returned "${body}". Check your domain & token.` };
    } catch (err) {
      return { ok: false, message: `DuckDNS request failed: ${String(err)}` };
    }
  }

  /**
   * Discovers a UPnP IGD router on the local LAN via SSDP and maps TCP `port`
   * to this PC's LAN IP so friends can connect without manual router setup.
   */
  async upnpForwardPort(
    port: number,
    description = 'LocalCraft Minecraft'
  ): Promise<{ ok: boolean; message: string; gateway?: string }> {
    const localIp = this.getLocalIp();
    if (localIp === '127.0.0.1') {
      return { ok: false, message: 'No active LAN network interface found for UPnP port forwarding.' };
    }

    const locations = await this.discoverUpnpLocations(2500);
    if (locations.length === 0) {
      return {
        ok: false,
        message: `No UPnP router responded on the network. Enable UPnP in your router or forward TCP ${port} to ${localIp} manually.`,
      };
    }

    for (const loc of locations) {
      try {
        const res = await fetch(loc, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) continue;
        const xml = await res.text();
        const service = this.extractWanControlUrl(xml, loc);
        if (!service) continue;

        const soapBody = `<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:AddPortMapping xmlns:u="${service.serviceType}">
      <NewRemoteHost></NewRemoteHost>
      <NewExternalPort>${port}</NewExternalPort>
      <NewProtocol>TCP</NewProtocol>
      <NewInternalPort>${port}</NewInternalPort>
      <NewInternalClient>${localIp}</NewInternalClient>
      <NewEnabled>1</NewEnabled>
      <NewPortMappingDescription>${description}</NewPortMappingDescription>
      <NewLeaseDuration>0</NewLeaseDuration>
    </u:AddPortMapping>
  </s:Body>
</s:Envelope>`;

        const soapRes = await fetch(service.controlUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'text/xml; charset="utf-8"',
            SOAPAction: `"${service.serviceType}#AddPortMapping"`,
          },
          body: soapBody,
          signal: AbortSignal.timeout(3500),
        });

        const gatewayHost = new URL(loc).hostname;
        if (soapRes.ok) {
          return {
            ok: true,
            gateway: gatewayHost,
            message: `Port ${port} auto-forwarded via UPnP on ${gatewayHost} -> ${localIp}:${port}`,
          };
        }
      } catch {
        // Try next discovered gateway
      }
    }

    return {
      ok: false,
      message: `Router found, but UPnP AddPortMapping was rejected. Forward TCP ${port} to ${localIp} manually or use playit.gg.`,
    };
  }

  private discoverUpnpLocations(timeoutMs: number): Promise<string[]> {
    return new Promise((resolve) => {
      const found = new Set<string>();
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      const searchTargets = [
        'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
        'urn:schemas-upnp-org:service:WANIPConnection:1',
        'urn:schemas-upnp-org:service:WANPPPConnection:1',
      ];

      let closed = false;
      const finish = () => {
        if (closed) return;
        closed = true;
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve(Array.from(found));
      };

      socket.on('error', () => finish());
      socket.on('message', (msg) => {
        const text = msg.toString('utf-8');
        const match = text.match(/^LOCATION:\s*(.+)$/im);
        if (match?.[1]) {
          found.add(match[1].trim());
        }
      });

      socket.bind(() => {
        for (const st of searchTargets) {
          const payload = Buffer.from(
            `M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`,
            'utf-8'
          );
          socket.send(payload, 0, payload.length, 1900, '239.255.255.250');
        }
      });

      setTimeout(finish, timeoutMs);
    });
  }

  private extractWanControlUrl(xml: string, baseUrl: string): { serviceType: string; controlUrl: string } | null {
    const serviceRegex = /<service>([\s\S]*?)<\/service>/gi;
    let match: RegExpExecArray | null;
    while ((match = serviceRegex.exec(xml)) !== null) {
      const block = match[1];
      const typeMatch = block.match(/<serviceType>\s*([^<]+?)\s*<\/serviceType>/i);
      const ctrlMatch = block.match(/<controlURL>\s*([^<]+?)\s*<\/controlURL>/i);
      if (!typeMatch || !ctrlMatch) continue;
      const serviceType = typeMatch[1].trim();
      if (/WAN(IP|PPP)Connection/i.test(serviceType)) {
        const resolved = new URL(ctrlMatch[1].trim(), baseUrl).toString();
        return { serviceType, controlUrl: resolved };
      }
    }
    return null;
  }

  async checkPort(port: number): Promise<{ open: boolean; message: string }> {
    const publicIp = await this.getPublicIp();
    if (!publicIp) {
      return { open: false, message: 'Could not detect public IP to test external reachability.' };
    }

    const reachable = await new Promise<boolean>((resolve) => {
      const socket = net.createConnection({ host: publicIp, port, timeout: 3500 });
      socket.on('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.on('timeout', () => {
        socket.destroy();
        resolve(false);
      });
      socket.on('error', () => {
        socket.destroy();
        resolve(false);
      });
    });

    if (reachable) {
      return { open: true, message: `Port ${port} is reachable on ${publicIp}!` };
    }

    return {
      open: false,
      message: `Port ${port} did not respond on ${publicIp}. Make sure the server is running and TCP port ${port} is forwarded to ${this.getLocalIp()} in your router.`,
    };
  }
}
