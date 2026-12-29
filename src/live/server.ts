import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { acceptSocket, refusal, refuse, type Socket, type SocketOptions } from './socket.js';

/**
 * The small server behind Live and Teleport: pages and files over HTTP, messages over WebSocket.
 *
 * It listens on this machine only (127.0.0.1), and that alone does not keep others out, since every page open in the
 * person's browser can send requests to this machine. So each request has to carry the key of this run, which is in the
 * address the person opens and nowhere else, and has to come to our own address: a page of a site whose name was pointed
 * at this machine has another `Host`, and a page of any other site has another `Origin`.
 */
export interface LiveServer {
  /** the address to open, with the key */
  url: string;
  port: number;
  /** what an address on this server looks like for our own pages */
  path: (route: string) => string;
  close: () => Promise<void>;
}

export interface Reply {
  status?: number;
  type: string;
  body: string | Uint8Array;
  /** headers beside the ones every answer has */
  headers?: Readonly<Record<string, string>>;
}

export interface LiveServerOptions {
  /** 0 takes a free one */
  port?: number;
  /** Answers a GET. `route` starts with a slash and has no key in it. Null is a 404. */
  page: (route: string, request: IncomingMessage) => Reply | null | Promise<Reply | null>;
  /** Takes a WebSocket at a route, or says null when there is none. */
  socket?: (route: string, request: IncomingMessage) => SocketOptions | null;
  /** Called with each accepted socket. */
  joined?: (socket: Socket, route: string) => void;
  /** how many sockets may be open at once */
  maxSockets?: number;
}

export async function startServer(options: LiveServerOptions): Promise<LiveServer> {
  const key = randomBytes(18).toString('base64url');
  const sockets = new Set<Socket>();
  const connections = new Set<Duplex>();
  let port = 0;

  /** The route of a request that may be answered, or how it is refused. */
  const routeOf = (request: IncomingMessage): { route: string } | { status: number; why: string } => {
    const own = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (!own.includes(request.headers.host ?? '')) return { status: 403, why: 'This server answers to its own address only.' };
    const { origin } = request.headers;
    if (origin !== undefined && !own.some((host) => origin === `http://${host}`)) return { status: 403, why: 'Another site may not ask this server.' };
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url ?? '/', `http://${own[0]}`).pathname);
    } catch {
      return { status: 400, why: 'That is no address.' };
    }
    const [, given = '', ...rest] = path.split('/');
    if (!sameKey(given, key)) return { status: 401, why: 'Open the address that Morph printed: it holds the key of this run.' };
    if (rest.some((part) => part === '..' || part.includes('\\') || part.includes('\0'))) return { status: 400, why: 'That is no address.' };
    return { route: `/${rest.join('/')}` };
  };

  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const send = ({ status = 200, type, body, headers = {} }: Reply): void => {
      response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', ...headers });
      response.end(request.method === 'HEAD' ? undefined : body);
    };
    const text = (status: number, body: string): void => send({ status, type: 'text/plain; charset=utf-8', body });
    const found = routeOf(request);
    if ('status' in found) return text(found.status, found.why);
    if (request.method !== 'GET' && request.method !== 'HEAD') return text(405, 'This server only gives.');
    const reply = await options.page(found.route, request);
    return reply ? send(reply) : text(404, 'There is nothing here.');
  };

  const server = createServer((request, response) => {
    answer(request, response).catch((e: unknown) => {
      // what went wrong is for the person at this machine, who is the only one who can ask
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(e instanceof Error ? e.message : String(e));
    });
  });
  server.on('connection', (connection) => {
    connections.add(connection);
    connection.on('close', () => connections.delete(connection));
  });
  server.on('upgrade', (request: IncomingMessage, connection: Duplex, head: Buffer) => {
    const found = routeOf(request);
    if ('status' in found) return refuse(connection, found.status, found.why);
    const wrong = refusal(request);
    if (wrong) return refuse(connection, wrong.status, wrong.why);
    const taken = options.socket?.(found.route, request);
    if (!taken) return refuse(connection, 404, 'There is nothing here.');
    if (sockets.size >= (options.maxSockets ?? 32)) return refuse(connection, 503, 'Too many windows are open on this server.');
    const socket = acceptSocket(request, connection, head, {
      ...taken,
      closed: (code) => {
        sockets.delete(socket);
        taken.closed?.(code);
      },
    });
    sockets.add(socket);
    options.joined?.(socket, found.route);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port: options.port ?? 0, host: '127.0.0.1' }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  port = (server.address() as AddressInfo).port;
  const path = (route: string): string => `/${key}${route}`;
  return {
    port,
    path,
    url: `http://127.0.0.1:${port}${path('/')}`,
    close: async () => {
      for (const socket of sockets) socket.close(1001, 'The server is closing.');
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      // the goodbyes go out, and nobody is waited for after that
      for (const connection of connections) connection.end();
      const late = setTimeout(() => {
        for (const connection of connections) connection.destroy();
      }, 200);
      await closed;
      clearTimeout(late);
    },
  };
}

/** Compared in a time that says nothing about how much of the key was right. */
function sameKey(given: string, key: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(key)];
  return a.length === b.length && timingSafeEqual(a, b);
}
