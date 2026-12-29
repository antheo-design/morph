import type { RunningComponent } from '../../capsule/runtime/drive.js';
import type { Capsule, CapsuleLeft } from '../../capsule/types.js';
import { Board, Pane, type Stage } from './board.js';
import { flick } from './flick.js';
import type { FromPage, FromServer, PhoneNews, VersionNews } from './messages.js';

/** The page of Live: one frame per framework, side by side, in step with the files and with each other. */

type FrameWindow = Window & { morphFrame: (container: Element, capsule: Capsule | null, onCall: (name: string, args: unknown[]) => void) => Promise<RunningComponent> };

const NAMES: Record<string, string> = { react: 'React', vue: 'Vue', svelte: 'Svelte', angular: 'Angular', 'react-native': 'React Native' };
/** What a person does with a component; a frame that moves under a still pointer is not among it. */
const USES = ['pointerdown', 'pointermove', 'keydown', 'input', 'wheel', 'touchstart'];

const base = document.baseURI;
const only = document.documentElement.dataset.only ?? '';
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  el.className = className;
  if (text) el.textContent = text;
  return el;
};

const board = new Board({ tell: (capsule) => send({ kind: 'state', capsule }) });
const cards = new Map<string, Card>();
let socket: WebSocket | null = null;
let last: Capsule | null = null;

/** A framework's part of the page: its name, how it stands, and the frame it runs in. */
class Card {
  readonly root = make('section', 'card');
  private readonly state = make('p', 'state');
  private readonly problem = make('p', 'problem');
  private readonly frames = make('div', 'frames');
  private readonly details = make('details', 'notes');
  private readonly calls = make('p', 'calls');
  private readonly pane: Pane;
  private news: VersionNews | null = null;

  constructor(readonly framework: string) {
    const name = NAMES[framework] ?? framework;
    this.root.setAttribute('aria-label', name);
    const head = make('header', 'head');
    const hand = make('button', 'btn hand', 'Send state');
    hand.type = 'button';
    hand.title = `Give the state of the ${name} version to all others`;
    hand.addEventListener('click', () => board.handOn(framework));
    const away = make('button', 'btn away', 'Send to phone');
    away.type = 'button';
    away.addEventListener('click', () => this.leave());
    head.append(make('h2', 'title', name), this.state, hand, away);
    flick(head, { moves: this.frames, able: () => phones > 0, away: () => this.leave() });
    if (!only) {
      const link = make('a', 'btn');
      link.href = new URL(`only/${framework}`, base).href;
      link.target = '_blank';
      link.textContent = 'Own window';
      head.append(link);
    }
    this.problem.setAttribute('role', 'status');
    this.calls.setAttribute('role', 'status');
    this.root.append(head, this.problem, this.frames, this.calls, this.details);
    this.pane = new Pane({ open: (news) => this.open(news), report: (problem, left) => this.report(problem, left) });
    board.panes.set(framework, this.pane);
  }

  /** The component goes to the phone: it leaves upwards, and is back in its place when the phone sends it. */
  private leave(): void {
    const capsule = this.pane.pack();
    if (!capsule) return;
    send({ kind: 'to-phone', capsule });
    document.body.classList.add('gone');
  }

  bring(news: VersionNews): void {
    this.news = news;
    this.report(news.problem, []);
    if (news.version > 0) {
      const first = !this.pane.shown;
      void this.pane.bring(news).then(() => {
        // the component was used elsewhere before this version was there
        if (first && last && board.together) void this.pane.take(last);
      });
    }
  }

  private report(problem: string | null, left: CapsuleLeft[]): void {
    const { news } = this;
    const why = problem ?? news?.problem ?? null;
    this.problem.textContent = why ?? '';
    this.root.classList.toggle('wrong', why !== null);
    const notes = [...(news?.notes ?? []), ...(news?.staying ?? []), ...left.map(({ name, why: reason }) => `${name} stayed behind: ${reason}.`)];
    this.state.textContent = !news || news.version === 0 ? '' : news.framework === 'react' ? 'Your file' : news.status === 'clean' ? 'Clean' : `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`;
    this.details.replaceChildren(make('summary', '', `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`), ...notes.map((note) => make('p', '', note)));
    this.details.hidden = notes.length === 0;
  }

  private async open(news: VersionNews): Promise<Stage> {
    const frame = make('iframe', 'frame');
    frame.title = `${NAMES[this.framework] ?? this.framework} version`;
    frame.src = new URL(`frame/${this.framework}/${news.version}`, base).href;
    const loaded = new Promise<void>((resolve) => frame.addEventListener('load', () => resolve(), { once: true }));
    this.frames.append(frame);
    await loaded;
    const page = frame.contentWindow as FrameWindow | null;
    const container = frame.contentDocument?.getElementById('root');
    if (!page?.morphFrame || !container) {
      frame.remove();
      throw new Error('Its script did not run. The browser console says why.');
    }
    return {
      start: async (capsule) => {
        const running = await page.morphFrame(container, capsule, (name, args) => this.called(name, args));
        for (const use of USES) page.addEventListener(use, (e) => e.isTrusted && board.touch(this.framework), { capture: true, passive: true });
        return running;
      },
      show: () => frame.classList.add('shown'),
      remove: () => frame.remove(),
    };
  }

  private called(name: string, args: unknown[]): void {
    const said = args.map((arg) => (arg instanceof Event || (typeof arg === 'object' && arg !== null && 'nativeEvent' in arg) ? 'event' : typeof arg === 'function' ? 'function' : (JSON.stringify(arg) ?? 'undefined'))).join(', ');
    this.calls.textContent = `${name}(${said.length > 160 ? `${said.slice(0, 160)}…` : said})`;
  }
}

function hear(message: FromServer): void {
  switch (message.kind) {
    case 'hello': {
      document.title = `${message.component}, Morph Live`;
      $('component').textContent = message.component;
      $('file').textContent = message.file;
      const wanted = message.frameworks.filter((framework) => !only || framework === only);
      for (const framework of wanted) {
        if (cards.has(framework)) continue;
        const card = new Card(framework);
        cards.set(framework, card);
        $('cards').append(card.root);
      }
      return;
    }
    case 'version':
      cards.get(message.framework)?.bring(message);
      return;
    case 'edit':
      $('edit').textContent = message.problem ?? (message.number === 1 ? '' : `Every version changed in ${message.ms} ms${message.anew.length ? `. ${message.anew.map((cell) => cell.replace(/^.*\//, '')).join(', ')} starts anew` : ''}`);
      $('edit').classList.toggle('problem', message.problem !== null);
      return;
    case 'state':
      last = message.capsule;
      board.hear(message.capsule, message.sent);
      if (message.sent) document.body.classList.remove('gone');
      return;
    case 'phone':
      phone(message);
  }
}

let phones = 0;
/** The code while there is one to type, and what the page can do once a phone is there. */
function phone({ phones: count, code, address }: PhoneNews): void {
  phones = count;
  document.body.classList.toggle('paired', count > 0);
  if (count === 0) document.body.classList.remove('gone');
  const button = $<HTMLButtonElement>('phone');
  button.hidden = false;
  button.textContent = count ? (count === 1 ? 'Phone connected' : `${count} phones connected`) : 'Connect a phone';
  $('code').textContent = code ? `${code.slice(0, 3)} ${code.slice(3)}` : '';
  $('code').setAttribute('aria-label', code ? [...code].join(' ') : '');
  $('address').textContent = address;
  const panel = $<HTMLDialogElement>('pair');
  if (panel.open && !code) panel.close();
}
$('phone').addEventListener('click', () => {
  send({ kind: 'code' });
  $<HTMLDialogElement>('pair').showModal();
});
$('back').addEventListener('click', () => document.body.classList.remove('gone'));

function send(message: FromPage): void {
  if ('capsule' in message) last = message.capsule;
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

/** Connects, and again when the server comes back; what is on the page stays meanwhile. */
function connect(wait = 250): void {
  const address = new URL('socket', base);
  address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:';
  const own = new WebSocket(address);
  socket = own;
  own.addEventListener('open', () => {
    wait = 250;
    $('gone').hidden = true;
  });
  own.addEventListener('message', ({ data }) => hear(JSON.parse(String(data)) as FromServer));
  own.addEventListener('close', () => {
    $('gone').hidden = false;
    setTimeout(() => connect(Math.min(wait * 2, 4000)), wait);
  });
}

const together = $<HTMLInputElement>('together');
together.addEventListener('change', () => {
  board.together = together.checked;
  document.body.classList.toggle('apart', !together.checked);
});

const frame = (): void => {
  board.step();
  requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
setInterval(() => board.setRight(), 400);
connect();
