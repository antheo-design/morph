import { readCapsule } from './capsule/check';
import type { Capsule } from './capsule/types';
import type { FromPhone, ToPhone } from './messages';

export type Status =
  /** not paired; `why` says what went wrong with the last try */
  | { at: 'away'; why: string | null }
  | { at: 'asking' }
  | { at: 'paired' }
  /** paired, but the connection broke: it is tried again until it works */
  | { at: 'lost' };

export interface LaptopOptions {
  changed: (status: Status) => void;
  /** a component's state from the laptop, checked. `sent`: it is meant to be used here now */
  state: (capsule: Capsule, sent: boolean) => void;
}

const ANSWER_WITHIN = 6000;
const TRY_AGAIN = [500, 1000, 2000, 4000, 8000];

/** The connection to the laptop: pairs with a code, and finds its way back by itself after the phone was asleep. */
export class Laptop {
  status: Status = { at: 'away', why: null };
  private socket: WebSocket | null = null;
  private token: string | null = null;
  private address = '';
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: LaptopOptions) {}

  /** `address` is a host and a port. */
  pair(address: string, code: string): void {
    this.token = null;
    this.address = address;
    this.connect({ kind: 'pair', code });
  }

  /** Whether it went out. */
  send(capsule: Capsule, sent: boolean): boolean {
    if (this.status.at !== 'paired') return false;
    this.say({ kind: 'state', capsule, sent });
    return true;
  }

  /** The app is in front again: no need to wait for the next try. */
  wake(): void {
    if (this.status.at !== 'lost') return;
    this.tries = 0;
    this.back();
  }

  close(): void {
    this.token = null;
    this.drop();
    this.is({ at: 'away', why: null });
  }

  private back(): void {
    if (this.token) this.connect({ kind: 'again', token: this.token });
  }

  private connect(first: FromPhone): void {
    this.drop();
    if (!this.token) this.is({ at: 'asking' });
    let socket: WebSocket;
    try {
      socket = new WebSocket(`ws://${this.address}/phone`);
    } catch {
      return this.is({ at: 'away', why: `${this.address} is no address.` });
    }
    this.socket = socket;
    this.timer = setTimeout(() => this.gone(socket), ANSWER_WITHIN);
    socket.onopen = () => {
      if (this.socket === socket) this.say(first);
    };
    socket.onmessage = (event) => {
      if (this.socket === socket) this.hear(String(event.data));
    };
    socket.onclose = () => this.gone(socket);
    socket.onerror = () => this.gone(socket);
  }

  private hear(text: string): void {
    let message: ToPhone;
    try {
      message = JSON.parse(text) as ToPhone;
    } catch {
      return;
    }
    switch (message.kind) {
      case 'paired':
        clearTimeout(this.timer);
        this.token = message.token;
        this.tries = 0;
        return this.is({ at: 'paired' });
      case 'refused':
        // once paired, this is about a state that could not be read: the connection is still good
        if (this.status.at === 'paired') return;
        this.token = null;
        this.drop();
        return this.is({ at: 'away', why: message.why });
      case 'state': {
        const read = readCapsule(JSON.stringify(message.capsule) ?? '');
        if ('capsule' in read) this.options.state(read.capsule, message.sent === true);
        return;
      }
      default:
    }
  }

  private gone(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.drop();
    if (!this.token) return this.is({ at: 'away', why: `No answer from ${this.address}. Is Morph running there, and is this phone on the same Wi-Fi?` });
    this.is({ at: 'lost' });
    this.timer = setTimeout(() => this.back(), TRY_AGAIN[Math.min(this.tries++, TRY_AGAIN.length - 1)]);
  }

  private drop(): void {
    clearTimeout(this.timer);
    const old = this.socket;
    this.socket = null;
    if (!old) return;
    old.onopen = old.onmessage = old.onclose = old.onerror = null;
    old.close();
  }

  private say(message: FromPhone): void {
    this.socket?.send(JSON.stringify(message));
  }

  private is(status: Status): void {
    this.status = status;
    this.options.changed(status);
  }
}

/** What a person typed as the laptop's address, with the port when they left it out; null when it is none. */
export function addressOf(typed: string, port: number): string | null {
  const found = /^(?:ws:\/\/|http:\/\/)?(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?\/?$/.exec(typed.trim());
  if (!found?.[1] || found[1].split('.').some((part) => Number(part) > 255) || Number(found[2] ?? port) > 65535) return null;
  return `${found[1]}:${found[2] ?? port}`;
}
