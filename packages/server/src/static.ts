import { existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};

/** Short addresses for the live showcase pages. */
const PAGES: Record<string, string> = {
  '/app': 'app.html',
  '/bank': 'bank.html',
  '/stage': 'stage.html',
  '/demo': 'index.html',
};

/**
 * Serves the built bank app (apps/demo-bank/dist) next to the API, so the live
 * showcase is one address: /app for phones, /bank for bank staff, /demo for the
 * desktop mockup. "/" goes to /app (the QR code's target). Returns false when
 * the request isn't for a page or file, so the API handles it.
 */
export function createStatic(dir: string) {
  const root = resolve(dir);
  return (req: IncomingMessage, res: ServerResponse): boolean => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    if (path.startsWith('/v1/') || path === '/v1') return false;
    if (path === '/') {
      res.writeHead(302, { Location: '/app' }).end();
      return true;
    }
    const page = PAGES[path.replace(/\/$/, '')];
    const file = page ? join(root, page) : resolve(root, '.' + normalize(path));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) return false;
    const hashed = file.includes(`${sep}assets${sep}`);
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      // Built assets have content hashes in their names; pages must always be fresh.
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
    return true;
  };
}
