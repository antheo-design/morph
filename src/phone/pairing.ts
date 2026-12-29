import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** How long a code can be used. */
export const CODE_LASTS = 5 * 60_000;
/** How many wrong ones one device may try, and all of them together, before the code is taken back. */
export const TRIES = 5;
export const TRIES_OF_ALL = 25;

export type Answer = { token: string } | { refused: string };

/**
 * Who may talk to the laptop. A phone proves that its owner can see the laptop's screen by typing the code shown there.
 * A code works once and for five minutes. In return the phone gets a long token of its own, for when it was asleep and
 * comes back: it holds for this run of Morph and is written down nowhere.
 *
 * Six digits can be guessed by a program that may try them all, so a device has five tries. It is told apart by its address,
 * and only it is shut out: a stranger on the network cannot use the code up for the phone it is meant for. Whoever has many
 * addresses ends the code after twenty-five, and nobody can pair until the person asks for a new one.
 */
export class Pairing {
  private code: { digits: string; until: number; wrong: Map<string, number> } | null = null;
  private readonly tokens = new Set<string>();

  constructor(private readonly now: () => number = Date.now) {}

  /** A new code to show. The one before it stops working. */
  offer(): string {
    const digits = String(randomInt(1_000_000)).padStart(6, '0');
    this.code = { digits, until: this.now() + CODE_LASTS, wrong: new Map() };
    return digits;
  }

  /** Takes the code back. */
  withdraw(): void {
    this.code = null;
  }

  /** `from`: the address of the device that gives it. */
  pair(given: string, from = ''): Answer {
    const { code } = this;
    if (!code) return { refused: 'There is no code to pair with right now. Ask for a new one on the laptop.' };
    if (this.now() > code.until) {
      this.code = null;
      return { refused: 'That code is too old. Ask for a new one on the laptop.' };
    }
    const tried = code.wrong.get(from) ?? 0;
    const last = { refused: 'That was the last try with this code. Ask for a new one on the laptop.' };
    if (tried >= TRIES) return last;
    if (!same(given, code.digits)) {
      code.wrong.set(from, tried + 1);
      if ([...code.wrong.values()].reduce((a, b) => a + b, 0) >= TRIES_OF_ALL) this.code = null;
      return tried + 1 < TRIES ? { refused: 'That is not the code on the laptop.' } : last;
    }
    this.code = null;
    const token = randomBytes(32).toString('base64url');
    this.tokens.add(token);
    return { token };
  }

  /** A phone that was paired in this run and comes back. */
  again(given: string): Answer {
    // every token is looked at, so the time says nothing about any of them
    let known: string | null = null;
    for (const token of this.tokens) if (same(given, token)) known = token;
    return known ? { token: known } : { refused: 'This phone has to be paired again.' };
  }

  /** Nobody who was paired is known any more. */
  forget(): void {
    this.tokens.clear();
    this.code = null;
  }
}

function same(given: string, wanted: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(wanted)];
  return a.length === b.length && timingSafeEqual(a, b);
}
