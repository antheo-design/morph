import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { makeProject } from '../analyzer/deps.js';
import { readCapsule } from '../capsule/index.js';
import { stayingLine } from '../capsule/instrument/outside.js';
import type { Capsule } from '../capsule/types.js';
import { CODE_LASTS } from '../phone/pairing.js';
import { startPhoneLink, type PhoneLink } from '../phone/link.js';
import { MorphError } from '../utils/errors.js';
import { toPosix } from '../utils/fs-safe.js';
import { readMessage } from '../utils/json-depth.js';
import { framePage, shellPage, SHELL_CSS } from './page/html.js';
import type { FromPage, FromServer, PhoneNews, VersionNews } from './page/messages.js';
import { startServer, type LiveServer, type Reply } from './server.js';
import { LiveSession, type LiveEdit, type LiveSessionOptions, type LiveVersion } from './session.js';
import type { Socket } from './socket.js';
import { FileWatch } from './watch.js';

export interface LiveOptions extends Omit<LiveSessionOptions, 'ready'> {
  /** 0, the default, takes a free one */
  port?: number;
  /** told after every edit, the first look at the files among them */
  edited?: (edit: LiveEdit) => void;
  /** lets phones on the local network join. The port is the one the app was written with */
  phone?: { port: number; news?: (news: PhoneNews) => void };
}

export interface Live {
  /** the address to open; it holds the key of this run */
  url: string;
  session: LiveSession;
  phone: PhoneLink | null;
  close: () => Promise<void>;
}

/** How many versions of a framework stay to be asked for: a slow window may still load the one before the last. */
const KEPT = 4;

/** `antheo-morph live Button.tsx`: the component in every framework on one page, in step with the file and with each other. */
export async function startLive(file: string, options: LiveOptions): Promise<Live> {
  const entry = resolve(file);
  if (!existsSync(entry)) throw new MorphError('not-found', `There is no file ${file}.`);
  const root = makeProject(entry, options).root;
  const script = await pageScript();
  const versions = new Map<string, Map<number, LiveVersion>>();
  const vendors = new Map<string, string>();
  const windows = new Set<Socket>();
  let state: Capsule | null = null;
  let last: LiveEdit | null = null;

  const tell = (message: FromServer, except?: Socket): void => {
    const text = JSON.stringify(message);
    for (const socket of windows) if (socket !== except) socket.send(text);
  };
  const keep = (version: LiveVersion): void => {
    const kept = versions.get(version.framework) ?? new Map<number, LiveVersion>();
    versions.set(version.framework, kept);
    if (version.version > 0) {
      kept.set(version.version, version);
      vendors.set(`${version.framework}/${version.vendor.id}`, version.vendor.js);
    }
    for (const old of [...kept.keys()].slice(0, -KEPT)) kept.delete(old);
    const used = new Set([...versions].flatMap(([framework, all]) => [...all.values()].map((v) => `${framework}/${v.vendor.id}`)));
    for (const id of vendors.keys()) if (!used.has(id)) vendors.delete(id);
  };

  const session = new LiveSession(entry, {
    ...options,
    ready: (version) => {
      keep(version);
      tell(newsOf(version));
    },
  });

  const script200 = (body: string | undefined): Reply | null => (body === undefined ? null : { type: 'text/javascript; charset=utf-8', body });
  const page = (route: string): Reply | null => {
    const base = server.path('/');
    const [, what = '', framework = '', id = ''] = route.split('/');
    const version = versions.get(framework)?.get(Number(id));
    const html = (body: string): Reply => ({ type: 'text/html; charset=utf-8', body, headers: { 'content-security-policy': "frame-ancestors 'self'" } });
    switch (what) {
      case '':
        return html(shellPage(base, null));
      case 'only':
        return options.targets.some((target) => target === framework) ? html(shellPage(base, framework)) : null;
      case 'live.js':
        return script200(script);
      case 'live.css':
        return { type: 'text/css; charset=utf-8', body: SHELL_CSS };
      case 'frame':
        return version ? html(framePage({ base, framework, version: version.version, vendor: version.vendor.id })) : null;
      case 'js':
        return script200(version?.js);
      case 'css':
        return version ? { type: 'text/css; charset=utf-8', body: version.css } : null;
      case 'vendor': {
        const reply = script200(vendors.get(`${framework}/${id}`));
        // its name is made from what is in it, so a window needs to load it once only
        return reply && { ...reply, headers: { 'cache-control': 'private, max-age=86400, immutable' } };
      }
      default:
        return null;
    }
  };

  // the way to a phone: open only when it was asked for, and closed to everyone without the code on this machine's screen
  let phoneNews: PhoneNews | null = null;
  let tooOld: NodeJS.Timeout | undefined;
  const say = (news: Partial<PhoneNews>): void => {
    if (!phone) return;
    phoneNews = { kind: 'phone', phones: phone.phones, code: null, address: `${phone.hosts[0] ?? 'this machine'}:${phone.port}`, ...news };
    tell(phoneNews);
    options.phone?.news?.(phoneNews);
  };
  const phone: PhoneLink | null = options.phone
    ? await startPhoneLink({
        port: options.phone.port,
        state: (capsule, sent) => {
          state = capsule;
          tell({ kind: 'state', capsule, ...(sent ? { sent } : {}) });
        },
        phones: () => {
          clearTimeout(tooOld);
          say({});
        },
      })
    : null;
  function offer(): void {
    if (!phone) return;
    clearTimeout(tooOld);
    say({ code: phone.code() });
    tooOld = setTimeout(() => say({}), CODE_LASTS);
    tooOld.unref();
  }

  const server: LiveServer = await startServer({
    port: options.port,
    page,
    socket: (route) => (route === '/socket' ? { message: hear, closed: () => forget() } : null),
    joined: (socket) => {
      windows.add(socket);
      const say = (message: FromServer): void => socket.send(JSON.stringify(message));
      say({ kind: 'hello', component: session.name || toPosix(relative(root, entry)), file: toPosix(relative(root, entry)), frameworks: [...options.targets] });
      for (const version of session.versions.values()) say(newsOf(version));
      if (last) say({ kind: 'edit', ...last });
      if (state) say({ kind: 'state', capsule: state });
      if (phoneNews) say(phoneNews);
    },
  });

  function hear(text: string, socket: Socket): void {
    // what a window sends is data from outside like any other: it is read whole before it goes to the others
    const message = readMessage(text);
    if (!message) return;
    const { kind, capsule } = message as { kind?: FromPage['kind']; capsule?: unknown };
    if (kind === 'code') return offer();
    if (kind !== 'state' && kind !== 'to-phone') return;
    const read = readCapsule(capsule);
    if ('problem' in read) return;
    state = read.capsule;
    if (kind === 'state') tell({ kind: 'state', capsule: state }, socket);
    phone?.send(state, kind === 'to-phone');
  }

  function forget(): void {
    for (const socket of windows) if (!socket.open) windows.delete(socket);
  }

  const update = async (): Promise<void> => {
    const edit = await session.update();
    watcher.set(session.files);
    last = edit;
    tell({ kind: 'edit', ...edit });
    options.edited?.(edit);
  };
  const watcher = new FileWatch(() => void update());
  watcher.set(session.files);
  await update();
  offer();
  return {
    url: server.url,
    session,
    phone,
    close: async () => {
      clearTimeout(tooOld);
      watcher.close();
      await phone?.close();
      await server.close();
      await session.close();
    },
  };
}

function newsOf({ framework, version, vendor, status, diagnostics, problem, staying, firsts }: LiveVersion): VersionNews {
  const notes = diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.message}${d.line ? ` (${d.file}, line ${d.line})` : ''}`);
  return { kind: 'version', framework, version, vendor: vendor.id, status, notes, problem, firsts, staying: staying.map(stayingLine) };
}

/** The page's own script, from the files beside this one. */
async function pageScript(): Promise<string> {
  const { outputFiles } = await build({ entryPoints: [join(dirname(fileURLToPath(import.meta.url)), 'page', 'main.js')], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022', logLevel: 'silent' });
  return outputFiles[0]?.text ?? '';
}
