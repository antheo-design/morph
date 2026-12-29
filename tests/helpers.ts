import { cpSync, existsSync, mkdtempSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { parse as parseSfc, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { compile as compileSvelte } from 'svelte/compiler';
import type { EmittedFile } from '../src/types.js';
import { checkNative } from '../src/native-check/index.js';

/** packages/morph */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FIXTURES = join(PACKAGE_ROOT, 'tests', 'fixtures', 'components');

/**
 * The folder test projects stand in. A project finds the types of its packages in the `node_modules` above it, and what a
 * machine happens to have there must not decide a test, so React's own types are put beside the projects, once.
 */
function projectsFolder(): string {
  const folder = join(tmpdir(), 'morph-test-projects');
  const packages = join(folder, 'node_modules');
  if (existsSync(packages)) return folder;
  mkdirSync(folder, { recursive: true });
  const making = mkdtempSync(join(folder, 'types-'));
  for (const name of ['@types/react', '@types/react-dom', 'csstype']) cpSync(join(PACKAGE_ROOT, 'node_modules', name), join(making, name), { recursive: true, dereference: true });
  try {
    renameSync(making, packages);
  } catch (error) {
    // another test process was faster
    rmSync(making, { recursive: true, force: true });
    if (!existsSync(packages)) throw error;
  }
  return folder;
}

/** A throwaway project (its own tsconfig) holding the given files; returns its folder and a remover. */
export function tempProject(files: Record<string, string>): { dir: string; file: (name: string) => string; remove: () => void } {
  const dir = mkdtempSync(join(projectsFolder(), 'morph-test-'));
  writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true } }\n');
  for (const [name, code] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), code);
  }
  return { dir, file: (name) => join(dir, name), remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

/** Two full garbage collections, after what is due has run, for tests of what a process holds (node:test gives no --expose-gc). */
export async function collectGarbage(): Promise<void> {
  setFlagsFromString('--expose_gc');
  const gc = runInNewContext('gc') as () => void;
  // (a WeakRef keeps what it was asked for until the job that asked ends)
  await new Promise((resolve) => setTimeout(resolve, 20));
  gc();
  await new Promise((resolve) => setTimeout(resolve, 20));
  gc();
}

/** Runs the real @vue/compiler-sfc over an SFC (script with types resolved through the other files, then template). */
export function assertVueCompiles(file: EmittedFile, all: EmittedFile[]): void {
  const byPath = new Map(all.map((f) => [`/v/${f.path}`, f.contents]));
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/^.*?\/v\//, '/v/');
  const { descriptor, errors } = parseSfc(file.contents, { filename: `/v/${file.path}` });
  if (errors.length) throw new Error(`${file.path}: ${errors.map((e) => e.message).join('; ')}`);
  compileScript(descriptor, { id: 'test', inlineTemplate: true, fs: { fileExists: (p) => byPath.has(norm(p)), readFile: (p) => byPath.get(norm(p)) } });
  if (descriptor.template) {
    const t = compileTemplate({ source: descriptor.template.content, filename: file.path, id: 'test', compilerOptions: { isTS: true } });
    if (t.errors.length) throw new Error(`${file.path}: ${t.errors.map((e) => (typeof e === 'string' ? e : e.message)).join('; ')}`);
  }
}

/** Runs the real svelte/compiler in runes mode. */
export function assertSvelteCompiles(file: EmittedFile): void {
  compileSvelte(file.contents, { filename: file.path, runes: true, generate: 'client' });
}

/** React Native output that parses, with no bare text in View/Pressable and no web tags left. */
export function assertReactNativeClean(file: EmittedFile): void {
  const { findings } = checkNative([file], { types: false });
  const problems = findings.filter((f) => f.severity === 'error' && (f.check === 'text' || f.code === 'rn-syntax')).map((f) => f.message);
  if (problems.length) throw new Error(`${file.path}: ${problems.join('; ')}`);
}

/** Every emitted file through its target's real compiler or parser. */
export function assertAllCompile(target: string, files: EmittedFile[]): void {
  for (const f of files) {
    if (target === 'vue' && f.path.endsWith('.vue')) assertVueCompiles(f, files);
    else if (target === 'svelte' && f.path.endsWith('.svelte')) assertSvelteCompiles(f);
    else if (target === 'react-native' && /\.tsx?$/.test(f.path)) assertReactNativeClean(f);
  }
}

export interface ProcInfo {
  pid: number;
  ppid: number;
  cmd: string;
}

/**
 * PowerShell 5.1's ConvertTo-Json writes some control characters inside strings raw (a command line can hold a tab, a
 * newline or worse), which JSON.parse refuses ("Bad control character in string literal"). Each one inside a string
 * is written as its \u escape; outside strings they are whitespace and stay as they are.
 */
export function escapeJsonControls(json: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i] ?? '';
    if (inString) {
      if (c === '\\') {
        out += c + (json[i + 1] ?? '');
        i++;
        continue;
      }
      if (c === '"') inString = false;
      const code = c.charCodeAt(0);
      out += code < 0x20 ? `\\u${code.toString(16).padStart(4, '0')}` : c;
      continue;
    }
    if (c === '"') inString = true;
    out += c;
  }
  return out;
}

/** Every process with its parent and command line (Windows through CIM, elsewhere through ps). */
export function processes(): ProcInfo[] {
  if (process.platform === 'win32') {
    const json = execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const rows = JSON.parse(escapeJsonControls(json)) as { ProcessId: number; ParentProcessId: number; CommandLine: string | null }[];
    return rows.map((r) => ({ pid: r.ProcessId, ppid: r.ParentProcessId, cmd: r.CommandLine ?? '' }));
  }
  return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8' })
    .split('\n')
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] ?? '' }));
}

/** Browser processes a sandbox run starts (Playwright's headless Chrome profile). */
export function sandboxBrowsers(): ProcInfo[] {
  // only what this process opened: another program on the machine may open browsers of its own meanwhile
  const own = new Set(processTree(process.pid));
  return processes().filter((p) => own.has(p.pid) && /playwright_chromiumdev_profile|--headless/.test(p.cmd) && /chrome|chromium/i.test(p.cmd));
}

/** The pid and every descendant of it, right now. */
export function processTree(root: number): number[] {
  const all = processes();
  const out = [root];
  for (let i = 0; i < out.length; i++) for (const p of all) if (p.ppid === out[i] && !out.includes(p.pid)) out.push(p.pid);
  return out;
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The antheo-morph-* temporary folders that exist right now. */
export function morphTempDirs(): string[] {
  return readdirSync(tmpdir()).filter((n) => n.startsWith('antheo-morph-'));
}
