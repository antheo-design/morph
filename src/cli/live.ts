import type { InstrumentTarget } from '../capsule/instrument/index.js';
import { startLive, type LiveOptions } from '../live/live.js';
import type { LiveEdit, LiveVersion } from '../live/session.js';
import type { PhoneNews } from '../live/page/messages.js';
import { writeApp, type WrittenApp } from '../phone/app.js';
import { phoneComponent, type PhoneComponent } from '../phone/component.js';
import { errorMessage } from '../utils/errors.js';
import { joined } from './words.js';

/** What `live --target` takes. React is always there: it is the file itself. */
export const LIVE_TARGETS: readonly InstrumentTarget[] = ['vue', 'svelte', 'angular', 'react'];

const NAMES: Record<string, string> = { react: 'React', vue: 'Vue', svelte: 'Svelte', angular: 'Angular' };
const nameOf = (framework: string): string => NAMES[framework] ?? framework;

/** What the terminal says after an edit: what changed and how long it took, or why nothing did. */
export function editLines(edit: LiveEdit, versions: Iterable<LiveVersion>): string[] {
  if (edit.problem !== null) return [`${edit.number === 1 ? 'Nothing to show yet' : 'Not changed'}: ${edit.problem}`];
  const lines: string[] = [];
  if (edit.number === 1) lines.push(`Ready in ${edit.ms} ms`);
  else if (edit.changed.length) lines.push(`${joined(edit.changed.map(nameOf))} changed in ${edit.ms} ms${edit.anew.length ? `. Started anew: ${edit.anew.map((cell) => cell.replace(/^.*\//, '')).join(', ')}` : ''}`);
  else lines.push('Saved, and no version is different');
  for (const { framework, status, problem, diagnostics } of versions) {
    // on an edit, only what needs a look; at the start, how each version is
    if (problem !== null) lines.push(`  ${nameOf(framework)}: ${problem}`);
    else if (framework !== 'react' && status !== 'clean') {
      const notes = diagnostics.filter((d) => d.severity !== 'info');
      lines.push(`  ${nameOf(framework)}: ${status}`, ...notes.slice(0, 5).map((d) => `    ${d.message}${d.line ? ` (${d.file}, line ${d.line})` : ''}`), ...(notes.length > 5 ? [`    and ${notes.length - 5} more, on the page`] : []));
    }
  }
  return lines;
}

/** The port the phone app knows. A fixed one, so an app that was written once finds Morph on every later run. */
export const PHONE_PORT = 47_470;

export interface RunLiveOptions extends Omit<LiveOptions, 'edited' | 'targets' | 'phone'> {
  targets?: InstrumentTarget[];
  /** the folder of the phone app: written when it is not there, and kept up with the file */
  phone?: string;
  /** default: the port every app that Morph wrote knows */
  phonePort?: number;
  say: (line: string) => void;
  /** ends the run */
  signal: AbortSignal;
}

/** `antheo-morph live <file>`: runs until the signal is given. */
export async function runLive(file: string, { say, signal, targets = ['vue'], phone, phonePort = PHONE_PORT, ...options }: RunLiveOptions): Promise<void> {
  const edits: LiveEdit[] = [];
  const news: PhoneNews[] = [];
  // the app is written after the page is up to date, one edit at a time
  let writing: Promise<void> = Promise.resolve();
  const tell = (edit: LiveEdit): void => {
    if (!live) return void edits.push(edit);
    for (const line of editLines(edit, live.session.versions.values())) say(line);
    if (phone !== undefined && edit.problem === null) writing = writing.then(() => toPhone(phone));
  };
  // how to start the app is said when it is first written, which is a later edit when the file has an error at the start
  let told = false;
  const toPhone = async (folder: string): Promise<void> => {
    if (!live || signal.aborted) return;
    try {
      const { root, aliases } = options;
      const component = await phoneComponent(file, { root, aliases, signal, name: live.session.name, ...live.session.given });
      for (const line of phoneLines(folder, component, writeApp(folder, component, { port: phonePort }), !told)) say(line);
      told = true;
    } catch (e) {
      say(`  Phone: ${errorMessage(e)}`);
    }
  };
  const phoneSaid = (now: PhoneNews): void => {
    if (!live) return void news.push(now);
    if (now.code) say(`\nPhone code: ${now.code}. Type it in the app on your phone. It works once, for five minutes. This computer is ${now.address}.`);
    else if (now.phones) say(`${now.phones === 1 ? 'A phone is' : `${now.phones} phones are`} connected.`);
  };
  let live: Awaited<ReturnType<typeof startLive>> | null = null;
  // the file is always there as it is, in React, beside what is made of it
  live = await startLive(file, { ...options, targets: ['react', ...targets.filter((target) => target !== 'react')], edited: tell, ...(phone === undefined ? {} : { phone: { port: phonePort, news: phoneSaid } }) });
  try {
    for (const edit of edits) tell(edit);
    await writing;
    for (const now of news.slice(-1)) phoneSaid(now);
    say(`\n  ${live.url}\n\nOpen it in a browser and save the file to change every version. Ctrl+C ends it.`);
    if (!signal.aborted) await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
  } finally {
    await writing;
    await live.close();
  }
}

/** What the terminal says of the phone app: how to start it the first time, then only what changed. */
export function phoneLines(folder: string, component: PhoneComponent, app: WrittenApp, first: boolean): string[] {
  const notes = component.diagnostics.filter((d) => d.severity === 'warning');
  const lines = [first ? `  React Native (experimental): ${component.status}, in ${app.folder}` : app.written.length ? 'The phone app changed' : ''].filter(Boolean);
  if (first || app.written.length) lines.push(...notes.slice(0, 5).map((d) => `    ${d.message}${d.line ? ` (${d.file}, line ${d.line})` : ''}`), ...(notes.length > 5 ? [`    and ${notes.length - 5} more`] : []));
  // state that stays behind has to be said here: the phone shows the component and nothing beside it
  if (first || app.written.length) lines.push(...component.staying.map((line) => `    ${line}`));
  if (app.kept.length) lines.push(`    left as you changed them: ${app.kept.join(', ')}`);
  if (first) lines.push(`    Start it: cd ${/\s/.test(folder) ? `"${folder}"` : folder}${app.install ? ' && npm install' : ''} && npx expo start, then open it with Expo Go.`);
  else if (app.install) lines.push('    It needs other packages now: run npm install in its folder.');
  return lines;
}
