import { createSocket } from 'node:dgram';
import { createServer, type IncomingMessage } from 'node:http';
import { BlockList, isIP, type AddressInfo, type Socket as Connection } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { Duplex } from 'node:stream';
import { readCapsule } from '../capsule/check.js';
import type { Capsule } from '../capsule/types.js';
import { acceptSocket, refusal, refuse, type Socket } from '../live/socket.js';
import { MorphError } from '../utils/errors.js';
import { readMessage } from '../utils/json-depth.js';
import type { ToPhone } from './messages.js';
import { Pairing, type Answer } from './pairing.js';

/**
 * The laptop's end of the way to a phone. Live's own server hears this machine only; a phone is another machine, so while
 * a person uses one, this second and much smaller server hears the local network. It serves no page and no file. It takes one kind
 * of connection, a WebSocket from a private address, and hears nothing from it but a pairing code until that is right.
 *
 * What passes is not encrypted, as with the server Expo itself runs for the phone: use it on a network you trust.
 */
export interface PhoneLink {
  port: number;
  /** this machine's addresses on the local network, the likeliest first */
  hosts: string[];
  /** A new code to show to the person; it works once, for five minutes. */
  code: () => string;
  /** Sends a state to every paired phone. `sent`: to be used there, not only to keep up. */
  send: (capsule: Capsule, sent: boolean) => void;
  readonly phones: number;
  close: () => Promise<void>;
}

export interface PhoneLinkOptions {
  /** 0, the default, takes a free one */
  port?: number;
  /** a component's state from a paired phone, already checked */
  state: (capsule: Capsule, sent: boolean) => void;
  /** called when a phone was paired, came back or left */
  phones?: (count: number) => void;
  now?: () => number;
  /** how long a device may stay that has not given a code, in milliseconds */
  patience?: number;
}

/** A device that is connected and has not given the code. */
interface Stranger {
  from: string;
  refused: number;
}

/** the most phones that are paired */
const MOST = 8;
/**
 * What a device gets before it has given the code. The app connects when it has one and says it at once, so little is enough:
 * two places for each address, of which a new connection takes the older one, ten seconds, and messages as long as a token. A
 * stranger can fill its own places with that, and nobody else's.
 */
const STRANGERS = { places: 16, each: 2, patience: 10_000, message: 1024, waiting: 64 << 10, tries: 10 } as const;
const KNOWN = { message: 16 << 20, waiting: 64 << 20 } as const;
/** connections of one address, those that never ask for a WebSocket among them */
const FROM_ONE = 16;

const PRIVATE = new BlockList();
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['100.64.0.0', 10], ['127.0.0.0', 8]] as const) PRIVATE.addSubnet(net, bits, 'ipv4');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');
PRIVATE.addSubnet('fe80::', 10, 'ipv6');
PRIVATE.addAddress('::1', 'ipv6');

/** Whether an address belongs to a network at home or at work, or to this machine. */
export function isPrivate(address: string): boolean {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
  const kind = isIP(plain);
  return kind !== 0 && PRIVATE.check(plain, kind === 4 ? 'ipv4' : 'ipv6');
}

/** Why a request may not become a connection; null when it may. */
function wrongWith(request: IncomingMessage): { status: number; why: string } | null {
  if (!isPrivate(request.socket.remoteAddress ?? '')) return { status: 403, why: 'Only the local network may connect.' };
  const host = request.headers.host ?? '';
  // by number, never by name: a name can be pointed at this machine by a stranger's web page
  if (!isIP(host.replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1'))) return { status: 403, why: 'Connect to this machine by its address.' };
  // a phone's app names the address it connects to; a page of another site names that site
  const { origin } = request.headers;
  if (origin !== undefined && origin !== `http://${host}`) return { status: 403, why: 'A web page may not connect.' };
  if (request.url !== '/phone') return { status: 404, why: 'There is nothing here.' };
  return refusal(request);
}

export async function startPhoneLink(options: PhoneLinkOptions): Promise<PhoneLink> {
  const pairing = new Pairing(options.now);
  const connections = new Set<Connection>();
  const waiting = new Map<Socket, Stranger>();
  const paired = new Set<Socket>();
  const tell = (socket: Socket, message: ToPhone): void => socket.send(JSON.stringify(message));

  const hear = (text: string, socket: Socket): void => {
    const message = readMessage(text);
    const stranger = waiting.get(socket);
    if (stranger) {
      let answer: Answer = { refused: 'Give the code on the laptop first.' };
      if (paired.size >= MOST) answer = { refused: 'Too many phones are connected.' };
      else if (message?.kind === 'pair' && typeof message.code === 'string') answer = pairing.pair(message.code, stranger.from);
      else if (message?.kind === 'again' && typeof message.token === 'string') answer = pairing.again(message.token);
      if ('refused' in answer) {
        tell(socket, { kind: 'refused', why: answer.refused });
        if (++stranger.refused >= STRANGERS.tries) socket.close(1008, 'No code was given.');
        return;
      }
      waiting.delete(socket);
      paired.add(socket);
      tell(socket, { kind: 'paired', token: answer.token });
      options.phones?.(paired.size);
      return;
    }
    if (!paired.has(socket)) return;
    if (!message) return tell(socket, { kind: 'refused', why: 'That message could not be read.' });
    if (message.kind !== 'state') return;
    const read = readCapsule(message.capsule);
    if ('problem' in read) return tell(socket, { kind: 'refused', why: read.problem });
    options.state(read.capsule, message.sent === true);
  };

  const server = createServer({ headersTimeout: 5000, requestTimeout: 10_000, connectionsCheckingInterval: 2000 }, (_, response) => {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('There is nothing here.');
  });
  server.on('connection', (connection) => {
    const from = connection.remoteAddress;
    if ([...connections].filter((c) => c.remoteAddress === from).length >= FROM_ONE) return void connection.destroy();
    connections.add(connection);
    connection.on('close', () => connections.delete(connection));
  });
  server.on('upgrade', (request: IncomingMessage, connection: Duplex, head: Buffer) => {
    const wrong = wrongWith(request);
    if (wrong) return refuse(connection, wrong.status, wrong.why);
    const from = request.socket.remoteAddress ?? '';
    const [oldest, ...others] = [...waiting].filter(([, s]) => s.from === from).map(([s]) => s);
    if (oldest && others.length + 1 >= STRANGERS.each) {
      waiting.delete(oldest);
      oldest.close(1008, 'A newer connection of this device took its place.');
    }
    if (waiting.size >= STRANGERS.places) return refuse(connection, 503, 'Too many devices are waiting to be paired.');
    const patience = setTimeout(() => {
      if (waiting.has(socket)) socket.close(1008, 'No code was given.');
    }, options.patience ?? STRANGERS.patience);
    patience.unref();
    const may = (): typeof KNOWN | typeof STRANGERS => (paired.has(socket) ? KNOWN : STRANGERS);
    const socket: Socket = acceptSocket(request, connection, Buffer.alloc(0), {
      message: hear,
      maxMessage: () => may().message,
      maxWaiting: () => may().waiting,
      closed: () => {
        clearTimeout(patience);
        waiting.delete(socket);
        if (paired.delete(socket)) options.phones?.(paired.size);
      },
    });
    waiting.set(socket, { from, refused: 0 });
    // what came right behind the request is heard once the device is known to be waiting
    if (head.length) connection.unshift(head);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', (e: NodeJS.ErrnoException) => reject(e.code === 'EADDRINUSE' ? new MorphError('port-in-use', `Port ${options.port}, where the phone app looks for Morph, is taken. Is another \`antheo-morph live --phone\` running?`) : e));
    server.listen({ port: options.port ?? 0, host: '0.0.0.0' }, () => {
      server.removeAllListeners('error');
      resolve();
    });
  });

  return {
    port: (server.address() as AddressInfo).port,
    hosts: localAddresses(networkInterfaces(), await routedAddress()),
    code: () => pairing.offer(),
    send: (capsule, sent) => {
      for (const socket of paired) tell(socket, { kind: 'state', capsule, sent });
    },
    get phones() {
      return paired.size;
    },
    close: async () => {
      pairing.forget();
      for (const socket of [...waiting.keys(), ...paired]) socket.close(1001, 'Morph is closing.');
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      for (const connection of connections) connection.end();
      const late = setTimeout(() => {
        for (const connection of connections) connection.destroy();
      }, 200);
      await closed;
      clearTimeout(late);
    },
  };
}

/** Adapters that virtual machines, containers and tunnels make, by their names and by the makers their hardware addresses name. */
const VIRTUAL_NAME = /^(?:vEthernet|docker|br-|veth|utun|tun|tap|virbr|vmnet|vboxnet|VMware|VirtualBox|Tailscale|ZeroTier)/i;
const VIRTUAL_MAC = /^(?:0a:00:27|08:00:27|00:50:56|00:0c:29|00:05:69|00:1c:14|00:15:5d|00:1c:42|02:42)/i;

/**
 * This machine's private addresses, the one a phone most likely reaches first: `routed`, by which the machine itself reaches
 * other networks, then home networks before office ones, and what virtual machines and tunnels make after all of them.
 */
export function localAddresses(all = networkInterfaces(), routed: string | null = null): string[] {
  const rank = (name: string, { address, mac }: { address: string; mac: string }): number =>
    (address.startsWith('169.254.') ? 8 : 0) + (VIRTUAL_NAME.test(name) || VIRTUAL_MAC.test(mac) ? 4 : 0) + (address === routed ? 0 : 2) + (address.startsWith('192.168.') ? 0 : 1);
  return Object.entries(all)
    .flatMap(([name, list]) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && isPrivate(a.address)).map((a) => ({ address: a.address, rank: rank(name, a) })))
    .sort((a, b) => a.rank - b.rank)
    .map((a) => a.address);
}

/** The address this machine would send from to another network; null without one. The system is asked for a way, and nothing is sent. */
function routedAddress(): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    const done = (address: string | null): void => {
      socket.close();
      resolve(address);
    };
    socket.once('error', () => done(null));
    // an address that is set aside for examples (RFC 5737), so it is nobody's
    socket.connect(9, '192.0.2.1', () => done(socket.address().address));
  });
}
