import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_ROOT } from './helpers.js';

/**
 * A local registry for the add tests: an HTTP server on 127.0.0.1, reachable by morph only because the tests pass the
 * programmatic, test-only `allowLoopback` option. Each route answers with a handler; every request is recorded.
 */
export interface SeenRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
}

export type Route = (res: ServerResponse, base: string) => void;

export interface RegistryServer {
  base: string;
  port: number;
  seen: SeenRequest[];
  close: () => Promise<void>;
}

export async function startRegistry(routes: Record<string, Route>): Promise<RegistryServer> {
  const seen: SeenRequest[] = [];
  let base = '';
  const server = createServer((req, res) => {
    seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    const route = routes[req.url ?? ''];
    if (!route) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"error":"not found"}');
      return;
    }
    route(res, base);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
  return {
    base,
    port,
    seen,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

/** A route that answers with this JSON (a function of the server's base URL). */
export const json = (body: (base: string) => unknown): Route => (res, base) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body(base)));
};

/** A route that answers a redirect with a body that never ends, and says what became of it. */
export function endlessRedirect(to: string): { route: Route; sent: () => number; closed: () => boolean } {
  let sent = 0;
  let closed = false;
  const chunk = Buffer.alloc(64 * 1024, 97);
  const route: Route = (res) => {
    res.writeHead(302, { location: to });
    res.on('close', () => (closed = true));
    const pump = (): void => {
      while (!closed) {
        sent += chunk.length;
        if (!res.write(chunk)) {
          res.once('drain', pump);
          return;
        }
      }
    };
    pump();
  };
  return { route, sent: () => sent, closed: () => closed };
}

const fixture = (name: string): string => readFileSync(join(PACKAGE_ROOT, 'tests', 'fixtures', 'registry', name), 'utf8');

/**
 * Realistic shadcn-format items (registry new-york-v4 layout): a block that imports a ui item through the registry
 * alias, `cn` from the npm `cn` package and Framer Motion; the ui item (Radix through `radix-ui`, lucide, Tailwind)
 * names the block back (a cycle) and the built-in `utils` item by its plain name.
 */
export function shadcnItems(): Record<string, Route> {
  return {
    '/r/terms-card.json': json((base) => ({
      $schema: 'https://ui.shadcn.com/schema/registry-item.json',
      name: 'terms-card',
      type: 'registry:block',
      title: 'Terms card',
      dependencies: ['motion@^12', 'cn'],
      registryDependencies: [`${base}/r/checkbox.json`],
      files: [{ path: 'registry/new-york-v4/blocks/terms-card/terms-card.tsx', type: 'registry:component', content: fixture('terms-card.tsx') }],
      cssVars: { light: { primary: 'oklch(0.2 0 0)' } },
      tailwind: { config: { theme: {} } },
      docs: 'Thanks for adding \u001b[31mterms\u001b[0m.',
    })),
    '/r/checkbox.json': json((base) => ({
      name: 'checkbox',
      type: 'registry:ui',
      dependencies: ['radix-ui', 'lucide-react'],
      registryDependencies: ['utils', `${base}/r/terms-card.json`],
      files: [{ path: 'registry/new-york-v4/ui/checkbox.tsx', type: 'registry:ui', content: fixture('checkbox.tsx') }],
    })),
    '/styles/new-york-v4/utils.json': json(() => ({
      name: 'utils',
      type: 'registry:lib',
      dependencies: ['clsx', 'tailwind-merge'],
      files: [{ path: 'registry/new-york-v4/lib/utils.ts', type: 'registry:lib', content: fixture('utils.ts') }],
    })),
  };
}
