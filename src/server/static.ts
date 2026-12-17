import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

// The built player client, and only that. Every request is resolved inside `root` or
// answered 404: the compiled server and shared modules sit next to dist/client, the map
// files and the map editor's build sit elsewhere, and none of them is ever served.
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.ogg': 'audio/ogg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

// Sent gzipped to a client that takes it (every browser). Pictures and fonts are packed already; a
// model is not, its geometry being plain numbers.
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.glb', '.map']);
const compress = promisify(gzip);
// Each file gzipped once, the first time it is asked for, and kept: by path, with the size and time it
// was written at, so a rebuild under a running server is compressed afresh.
type Compressed = Map<string, { stamp: string; body: Promise<Buffer> }>;

export function createStaticHandler(root: string): (request: IncomingMessage, response: ServerResponse) => void {
  const base = resolve(root);
  const compressed: Compressed = new Map();
  return (request, response) => {
    void serve(base, compressed, request, response);
  };
}

const acceptsGzip = (request: IncomingMessage): boolean =>
  /(?:^|,)\s*gzip\s*(?:,|$|;\s*q=(?!0(?:\.0*)?\s*(?:,|$)))/i.test(String(request.headers['accept-encoding'] ?? ''));

function gzipped(compressed: Compressed, path: string, stamp: string): Promise<Buffer> {
  const kept = compressed.get(path);
  if (kept?.stamp === stamp) return kept.body;
  const body = readFile(path).then((file) => compress(file));
  compressed.set(path, { stamp, body });
  // A failed read may be tried again by the next request.
  body.catch(() => compressed.delete(path));
  return body;
}

async function serve(base: string, compressed: Compressed, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    // The base URL is only there to parse a request path; no absolute URL is ever built from it.
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://unused').pathname);
    const path = resolve(base, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (!path.startsWith(base + sep)) {
      response.writeHead(404).end();
      return;
    }
    const info = await stat(path);
    if (!info.isFile()) {
      response.writeHead(404).end();
      return;
    }
    // Vite names everything under assets/ by content hash, so those may be cached for
    // good; index.html is what points at the current hashes and must always be refetched,
    // or a rebuilt game would keep serving the old bundle through any caching proxy.
    const hashed = pathname.startsWith('/assets/');
    const compressible = COMPRESSIBLE.has(extname(path));
    const body = compressible && acceptsGzip(request) ? await gzipped(compressed, path, `${info.size}:${info.mtimeMs}`) : null;
    response.writeHead(200, {
      'Content-Type': CONTENT_TYPES[extname(path)] ?? 'application/octet-stream',
      'Content-Length': body?.length ?? info.size,
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(compressible ? { Vary: 'Accept-Encoding' } : {}),
      ...(body ? { 'Content-Encoding': 'gzip' } : {}),
    });
    if (request.method === 'HEAD') response.end();
    else if (body) response.end(body);
    // No further than Content-Length said, even if the file has grown since.
    else createReadStream(path, { end: Math.max(info.size - 1, 0) }).on('error', () => response.destroy()).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
}
