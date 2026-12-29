import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { TextDecoder } from 'node:util';

/**
 * The server's side of a WebSocket (RFC 6455): text messages both ways, over the connection Node's http server hands to
 * its `upgrade` event. No compression and no binary messages, which nothing here sends: a peer that sends one is told so and
 * closed, as the standard says.
 */
export interface Socket {
  /** Sends a text. Nothing happens once the connection is closed. */
  send: (text: string) => void;
  /** Says goodbye and closes; the peer has two seconds to answer. */
  close: (code?: number, reason?: string) => void;
  readonly open: boolean;
}

export interface SocketOptions {
  message: (text: string, socket: Socket) => void;
  /** Called once, however it ended. 1006 means without a goodbye. */
  closed?: (code: number) => void;
  /** the longest message accepted, in bytes; a function is asked each time, for a peer that may say more once it is known */
  maxMessage?: number | (() => number);
  /** a peer that does not take what it is sent is closed when this many bytes wait for it */
  maxWaiting?: number | (() => number);
  /** how often to ask a quiet peer whether it is still there, in milliseconds */
  heartbeat?: number;
}

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const TEXT = 1;
const BINARY = 2;
const CLOSE = 8;
const PING = 9;
const PONG = 10;
/** The most parts of one message: a client that sends 16 MB in parts of 2 KB is within it. Empty parts cost memory and have no bytes to count. */
const MOST_PARTS = 8192;
/** Pieces of a frame that wait to be put together; a peer that sends a byte at a time would leave millions. */
const MOST_PIECES = 1024;

/** Whether a request asks for a WebSocket as the standard wants it; else what is wrong with it. */
export function refusal(request: IncomingMessage): { status: 400 | 426; why: string } | null {
  const { headers } = request;
  const has = (header: string | undefined, word: string): boolean => (header ?? '').split(',').some((part) => part.trim().toLowerCase() === word);
  if (request.method !== 'GET' || !has(headers.upgrade, 'websocket') || !has(headers.connection, 'upgrade')) return { status: 400, why: 'This address speaks WebSocket only.' };
  if (headers['sec-websocket-version'] !== '13') return { status: 426, why: 'This server speaks version 13 of WebSocket.' };
  const key = headers['sec-websocket-key'] ?? '';
  return /^[A-Za-z0-9+/]{21}[AQgw]==$/.test(key) ? null : { status: 400, why: 'The WebSocket key is not one.' };
}

/** Answers a refused upgrade in plain HTTP and closes the connection. */
export function refuse(connection: Duplex, status: number, why: string): void {
  const reason = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 426: 'Upgrade Required', 503: 'Service Unavailable' }[status] ?? 'Refused';
  connection.on('error', () => {});
  connection.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n${status === 426 ? 'Sec-WebSocket-Version: 13\r\n' : ''}Content-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(why)}\r\n\r\n${why}`);
}

/** Takes over a connection whose request passed `refusal`. `head` is what had already arrived behind the request. */
export function acceptSocket(request: IncomingMessage, connection: Duplex, head: Buffer, options: SocketOptions): Socket {
  const { heartbeat = 20_000 } = options;
  const limit = (given: SocketOptions['maxMessage'], usual: number): number => (typeof given === 'function' ? given() : given ?? usual);
  const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}${GUID}`).digest('base64');
  let state: 'open' | 'closing' | 'closed' = 'open';
  let goodbye = 1006;
  let answered = true;
  let farewell: NodeJS.Timeout | undefined;

  // every way to write goes through here, so whatever a peer makes us say counts for what waits for it
  const write = (opcode: number, payload: Buffer): void => {
    if (state === 'closed') return;
    connection.cork();
    connection.write(header(opcode, payload.length));
    connection.write(payload);
    connection.uncork();
    if (connection.writableLength <= limit(options.maxWaiting, 64 << 20)) return;
    goodbye = 1013;
    end();
  };
  // the answer to the latest ping is the only one that has to go out (RFC 6455, 5.5.3): the others are not kept for a slow peer
  let unanswered: Buffer | null = null;
  const pong = (payload: Buffer): void => {
    if (connection.writableNeedDrain) unanswered = payload;
    else write(PONG, payload);
  };
  connection.on('drain', () => {
    const payload = unanswered;
    unanswered = null;
    if (payload && state === 'open') write(PONG, payload);
  });
  const end = (): void => {
    if (state === 'closed') return;
    state = 'closed';
    clearInterval(beat);
    clearTimeout(farewell);
    connection.destroy();
    options.closed?.(goodbye);
  };
  const close = (code: number, reason: string): void => {
    if (state !== 'open') return;
    state = 'closing';
    const text = Buffer.from(reason, 'utf8').subarray(0, 123);
    const payload = Buffer.alloc(2 + text.length);
    payload.writeUInt16BE(code, 0);
    text.copy(payload, 2);
    write(CLOSE, payload);
    farewell = setTimeout(end, 2000);
    farewell.unref();
  };
  /** The peer broke the rules: nothing it sends after that is read. */
  const fail = (code: number, reason: string): void => {
    goodbye = code;
    close(code, reason);
    connection.removeListener('data', read);
    connection.resume();
  };

  const socket: Socket = {
    send(text) {
      if (state === 'open') write(TEXT, Buffer.from(text, 'utf8'));
    },
    close(code = 1000, reason = '') {
      if (state === 'open') goodbye = code;
      close(code, reason);
    },
    get open() {
      return state === 'open';
    },
  };

  const parts: Buffer[] = [];
  let size = 0;
  let inMessage = false;
  const frame = (final: boolean, opcode: number, payload: Buffer): void => {
    if (opcode === CLOSE) {
      if (payload.length === 1) return fail(1002, 'The reason for closing is cut off.');
      const code = payload.length ? payload.readUInt16BE(0) : 1005;
      if (payload.length && !closeCode(code)) return fail(1002, 'That is no code for closing.');
      if (state === 'open') {
        goodbye = code;
        state = 'closing';
        write(CLOSE, payload.subarray(0, 2));
      }
      connection.end(end);
      return;
    }
    if (state !== 'open') return;
    if (opcode === PING) return pong(payload);
    if (opcode === PONG) return;
    if (opcode === BINARY) return fail(1003, 'Only text is spoken here.');
    if (opcode === TEXT ? inMessage : opcode !== 0 || !inMessage) return fail(1002, 'A part of a message is out of order.');
    if (parts.length >= MOST_PARTS) return fail(1009, `A message may have ${MOST_PARTS} parts.`);
    parts.push(payload);
    size += payload.length;
    inMessage = !final;
    if (!final) return;
    const whole = parts.length === 1 ? payload : Buffer.concat(parts, size);
    parts.length = 0;
    size = 0;
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(whole);
    } catch {
      return fail(1007, 'The message is not UTF-8.');
    }
    // whatever a peer says, it may not end the program that hears it
    try {
      options.message(text, socket);
    } catch {
      fail(1011, 'That message could not be read.');
    }
  };

  // what arrived and is not a whole frame yet, in the pieces it came in: a long message is put together once
  let waiting: Buffer[] = [];
  let held = 0;
  let needed = 2;
  const read = (chunk: Buffer): void => {
    answered = true;
    waiting.push(chunk);
    held += chunk.length;
    if (waiting.length > MOST_PIECES) waiting = [Buffer.concat(waiting, held)];
    while (held >= needed) {
      const bytes = waiting.length === 1 ? (waiting[0] as Buffer) : Buffer.concat(waiting, held);
      waiting = [bytes];
      const [first, second] = [bytes[0] as number, bytes[1] as number];
      const opcode = first & 15;
      const short = second & 127;
      const control = opcode >= 8;
      if (first & 0x70) return fail(1002, 'No extension was agreed.');
      if (!(second & 128)) return fail(1002, 'A client has to mask what it sends.');
      if (control ? opcode > PONG || short > 125 || !(first & 128) : opcode > BINARY) return fail(1002, 'That is no frame.');
      const start = 2 + (short === 126 ? 2 : short === 127 ? 8 : 0) + 4;
      if (held < start) {
        needed = start;
        return;
      }
      const length = short === 126 ? bytes.readUInt16BE(2) : short === 127 ? Number(bytes.readBigUInt64BE(2)) : short;
      const most = limit(options.maxMessage, 16 << 20);
      if (!control && size + length > most) return fail(1009, `A message may have ${most} bytes.`);
      if (held < start + length) {
        needed = start + length;
        return;
      }
      const payload = Buffer.from(bytes.subarray(start, start + length));
      for (let i = 0; i < length; i++) payload[i] = (payload[i] as number) ^ (bytes[start - 4 + (i & 3)] as number);
      const rest = bytes.subarray(start + length);
      waiting = rest.length ? [rest] : [];
      held = rest.length;
      needed = 2;
      frame((first & 128) !== 0, opcode, payload);
      if (state === 'closed' || !connection.listeners('data').includes(read)) return;
    }
  };

  const beat = setInterval(() => {
    if (!answered) return end();
    answered = false;
    if (state === 'open') write(PING, Buffer.alloc(0));
  }, heartbeat);
  beat.unref();

  connection.on('error', end);
  // Node leaves our half of an http connection open when the peer hangs up: `end` is the moment it did
  connection.on('end', end);
  connection.on('close', end);
  connection.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  connection.on('data', read);
  if (head.length) read(head);
  return socket;
}

function header(opcode: number, length: number): Buffer {
  const first = 128 | opcode;
  if (length < 126) return Buffer.from([first, length]);
  const bytes = Buffer.alloc(length < 65536 ? 4 : 10);
  bytes[0] = first;
  bytes[1] = length < 65536 ? 126 : 127;
  if (length < 65536) bytes.writeUInt16BE(length, 2);
  else bytes.writeBigUInt64BE(BigInt(length), 2);
  return bytes;
}

/** The codes a peer may send (RFC 6455, 7.4). */
const closeCode = (code: number): boolean => (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) || (code >= 3000 && code <= 4999);
