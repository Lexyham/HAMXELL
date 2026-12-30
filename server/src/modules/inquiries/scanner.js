import net from 'node:net';
import { scanBuiltin } from '../media/validators.js';

/**
 * Minimal clamd client (INSTREAM over TCP). Used only when CLAMAV_HOST is set.
 * @param {{ host: string, port?: number, timeoutMs?: number, chunkSize?: number }} o
 */
export function createClamAv({ host, port = 3310, timeoutMs = 15_000, chunkSize = 64 * 1024 }) {
  return {
    /** @param {Buffer} buf @returns {Promise<{ status: 'CLEAN'|'INFECTED'|'ERROR', engine: 'clamav', signature?: string }>} */
    scan(buf) {
      return new Promise((resolve) => {
        const sock = net.connect({ host, port });
        let reply = ''; let done = false;
        const finish = (r) => { if (done) return; done = true; sock.destroy(); resolve(r); };
        sock.setTimeout(timeoutMs, () => finish({ status: 'ERROR', engine: 'clamav' }));
        sock.on('error', () => finish({ status: 'ERROR', engine: 'clamav' }));
        sock.on('data', (d) => { reply += d.toString('latin1'); });
        sock.on('end', () => {
          const text = reply.replace(/\0/g, '').trim();
          const found = /^stream:\s*(.+)\s+FOUND$/.exec(text);
          if (found) return finish({ status: 'INFECTED', engine: 'clamav', signature: found[1].slice(0, 120) });
          return finish(/^stream:\s*OK$/.test(text) ? { status: 'CLEAN', engine: 'clamav' } : { status: 'ERROR', engine: 'clamav' });
        });
        sock.on('connect', () => {
          sock.write('zINSTREAM\0');
          for (let off = 0; off < buf.length; off += chunkSize) {
            const part = buf.subarray(off, off + chunkSize);
            const len = Buffer.alloc(4); len.writeUInt32BE(part.length);
            sock.write(len); sock.write(part);
          }
          sock.write(Buffer.alloc(4));
        });
      });
    },
  };
}

/**
 * Built-in checks always run. ClamAV adds a verdict when reachable; an unavailable optional engine is recorded
 * as skipped so callers can audit the fallback without treating a transport failure as a clean engine verdict.
 * @param {{ clamav?: { scan(buf: Buffer): Promise<any> } | null }} [o]
 */
export function createScanner({ clamav = null } = {}) {
  return {
    engine: clamav ? 'clamav+builtin' : 'builtin',
    async scan(buf) {
      const local = scanBuiltin(buf);
      if (local.status !== 'CLEAN' || !clamav) return local;
      const remote = await clamav.scan(buf);
      if (remote.status === 'CLEAN') return { status: 'CLEAN', engine: 'clamav+builtin' };
      if (remote.status === 'INFECTED') return remote;
      return { ...local, clamavSkipped: true, skipReason: 'unavailable' };
    },
  };
}
