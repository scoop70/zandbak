// Maakt http://<hostname>.local bereikbaar zonder DNS-server of routerinstellingen:
// beantwoordt mDNS A-vragen (RFC 6762) met de LAN-IPv4-adressen van deze computer en
// adverteert een _http._tcp-service (zichtbaar in o.a. Bonjour-browsers).
// iOS, macOS, Windows 10+ en Linux (Avahi/systemd-resolved) lossen .local-namen op via mDNS.
import os from 'node:os';
import makeMdns from 'multicast-dns';
import { logger } from './logger.js';

const log = logger.scope('mdns');

export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push(a.address);
  }
  return out;
}

export class MdnsResponder {
  private mdns: ReturnType<typeof makeMdns> | null = null;
  error: string | null = null;

  constructor(private hostname: string, private port: number) {}

  get fqdn(): string {
    return `${this.hostname}.local`;
  }

  start(): void {
    try {
      this.mdns = makeMdns({ reuseAddr: true, loopback: true });
    } catch (e) {
      this.error = (e as Error).message;
      log.warn('mDNS niet beschikbaar', e);
      return;
    }
    const host = this.fqdn.toLowerCase();
    const service = `Skylight Ceiling._http._tcp.local`;
    this.mdns.on('error', (e: Error) => {
      this.error = e.message;
      log.warn('mDNS-fout', e);
    });
    this.mdns.on('query', (q) => {
      const answers: makeMdns.ResponsePacket['answers'] = [];
      for (const qu of q.questions) {
        const name = qu.name.toLowerCase();
        if (name === host && (qu.type === 'A' || (qu.type as string) === 'ANY')) {
          for (const ip of lanAddresses()) answers.push({ name: this.fqdn, type: 'A', ttl: 120, data: ip, flush: true } as never);
        } else if (name === '_http._tcp.local' && qu.type === 'PTR') {
          answers.push({ name: '_http._tcp.local', type: 'PTR', ttl: 120, data: service });
          answers.push({ name: service, type: 'SRV', ttl: 120, data: { port: this.port, target: this.fqdn, priority: 0, weight: 0 } });
          answers.push({ name: service, type: 'TXT', ttl: 120, data: ['path=/', 'control=/control', 'status=/status'] });
          for (const ip of lanAddresses()) answers.push({ name: this.fqdn, type: 'A', ttl: 120, data: ip });
        }
      }
      if (answers.length) this.mdns!.respond({ answers });
    });
    // aankondigen bij start
    const announce = () => {
      const ips = lanAddresses();
      if (ips.length) this.mdns?.respond({ answers: ips.map((ip) => ({ name: this.fqdn, type: 'A', ttl: 120, data: ip, flush: true }) as never) });
    };
    announce();
    setTimeout(announce, 1000).unref();
    log.info(`mDNS actief: http://${this.fqdn}${this.port === 80 ? '' : ':' + this.port} -> ${lanAddresses().join(', ') || '(geen LAN-adres)'}`);
  }

  stop(): void {
    this.mdns?.destroy();
    this.mdns = null;
  }
}
