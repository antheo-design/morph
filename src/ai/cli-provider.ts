import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { delimiter, dirname, join, win32 } from 'node:path';
import { MorphError } from '../utils/errors.js';
import { cleanup, makeTempDir } from '../utils/cleanup.js';

/**
 * Local official CLI providers (v0.3 Milestone A): assisted mode asks the user's own installed, unmodified vendor CLI
 * (Claude Code, Codex, Gemini CLI) for one text answer, as a separate program, for personal local use. morph never
 * reads, locates, copies or logs any login, token or credential file of these CLIs and passes no flag that changes how
 * they sign in (no `--bare` on claude: the docs say bare mode does not use the subscription login). The child inherits
 * the environment like every child process; nothing is added to it.
 *
 * Facts used (notes v03/web-facts.md, read 4 Dec 2026), and what was NOT CONFIRMED there:
 * - claude: `-p` prints one answer and exits; piped stdin is read in -p mode (capped at 10 MB by Claude Code); with
 *   both stdin and a prompt argument, the argument is the instruction. Whether `-p` with no argument takes the whole
 *   prompt from stdin is NOT CONFIRMED, so a fixed instruction (never file content) is passed as the -p argument.
 *   `--tools ""` disables built-in tools, `--disallowedTools "mcp__*"` MCP tools; failures inside the run (no login)
 *   are printed on stdout with a non-zero exit.
 * - codex: `codex exec -` reads the whole prompt from stdin and prints only the final message on stdout; `--sandbox
 *   read-only`; exec needs a Git repo unless `--skip-git-repo-check`; `--ephemeral` writes no session files. Its exit
 *   codes are NOT CONFIRMED (any non-zero is reported as a failure with its number).
 * - gemini: `-p` text "Appended to stdin input if provided. Forces non-interactive mode"; exit codes 0, 1, 42 (input
 *   error), 53 (turn limit exceeded). Unpaid and Google One users were moved to Antigravity CLI (`agy`) on 18 June 2026.
 * A flag that a future CLI version drops makes the CLI exit non-zero: reported as an error naming the CLI and its exit
 * code, never as an empty or partial answer.
 */
export const CLI_PROVIDERS = ['claude-cli', 'codex-cli', 'gemini-cli'] as const;
export type CliProviderName = (typeof CLI_PROVIDERS)[number];

/**
 * For tests only (programmatic, never read from a flag, a file or an MCP argument): run this program in place of the
 * vendor CLI, with `args` before the provider's own arguments (a test passes the Node binary and a script path).
 */
export interface CliExecutable {
  file: string;
  args?: readonly string[];
}

/** The fixed instruction given as an argument where the CLI needs one; the prompt itself only ever goes on stdin. */
const STDIN_INSTRUCTION = 'Follow the instructions given on standard input. Reply with text only.';

interface CliSpec {
  bin: string;
  label: string;
  install: string;
  args: (model: string | undefined) => string[];
  exitMeaning: Record<number, string>;
}

const SPECS: Record<CliProviderName, CliSpec> = {
  'claude-cli': {
    bin: 'claude',
    label: 'Claude Code',
    install: 'https://code.claude.com/docs/en/setup (Windows PowerShell: irm https://claude.ai/install.ps1 | iex; macOS, Linux, WSL: curl -fsSL https://claude.ai/install.sh | bash; or npm install -g @anthropic-ai/claude-code@latest)',
    args: (model) => ['-p', STDIN_INSTRUCTION, '--output-format', 'text', '--tools', '', '--disallowedTools', 'mcp__*', '--no-session-persistence', ...(model ? ['--model', model] : [])],
    exitMeaning: {},
  },
  'codex-cli': {
    bin: 'codex',
    label: 'Codex CLI',
    install: 'npm install -g @openai/codex (or see https://github.com/openai/codex)',
    args: (model) => ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '--color', 'never', ...(model ? ['--model', model] : []), '-'],
    exitMeaning: {},
  },
  'gemini-cli': {
    bin: 'gemini',
    label: 'Gemini CLI',
    install: 'npm install -g @google/gemini-cli (note: unpaid and Google One accounts were moved to Antigravity CLI on 18 June 2026; Gemini CLI now targets Gemini Code Assist Standard and Enterprise)',
    args: (model) => ['-p', STDIN_INSTRUCTION, '--output-format', 'text', ...(model ? ['--model', model] : [])],
    exitMeaning: { 42: ' (input error)', 53: ' (turn limit exceeded)' },
  },
};

export function isCliProvider(name: string): name is CliProviderName {
  return (CLI_PROVIDERS as readonly string[]).includes(name);
}

/** A model id passed as an argument: never one that could read as a flag. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@~-]{0,127}$/;

/** The largest prompt sent on stdin (Claude Code itself refuses piped stdin over 10 MB). */
export const MAX_CLI_PROMPT_BYTES = 4 * 1024 * 1024;
/** The most stdout kept: more than that stops the run. */
export const MAX_CLI_STDOUT_BYTES = 4 * 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;
const DEFAULT_CLI_TIMEOUT_MS = 600_000;

/** Where to look for an executable: the platform, PATH and PATHEXT, and how to read the disk (tests pass fixtures). */
export interface ResolveEnv {
  platform: NodeJS.Platform;
  path: string;
  pathExt: string;
  /** the Node binary that runs an npm shim's script */
  nodePath: string;
}

export interface ResolvedExecutable {
  file: string;
  args: string[];
  /** the file found on PATH (the shim itself, for an npm .cmd shim) */
  found: string;
}

const isFile = (p: string): boolean => existsSync(p) && statSync(p).isFile();

/**
 * Finds `bin` on PATH without a shell. On Windows each folder is tried with each PATHEXT extension in order, as cmd
 * does. An .exe or .com is started directly. A .cmd or .bat cannot be started without a shell, which morph never uses:
 * an npm shim (`"%dp0%\node_modules\...\cli.js" %*`) is run as Node with its script; any other script shim is an error
 * that says so. Returns null when nothing is found.
 */
export function resolveExecutable(bin: string, env: ResolveEnv): ResolvedExecutable | null {
  const windows = env.platform === 'win32';
  const folders = env.path.split(windows ? ';' : delimiter).map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
  const exts = windows ? env.pathExt.split(';').map((e) => e.trim().toLowerCase()).filter((e) => e.startsWith('.')) : [''];
  for (const folder of folders) {
    for (const ext of exts) {
      const candidate = join(folder, `${bin}${ext}`);
      if (!isFile(candidate)) continue;
      if (!windows || ext === '.exe' || ext === '.com') return { file: candidate, args: [], found: candidate };
      if (ext === '.cmd' || ext === '.bat') return fromShim(candidate, env);
      // another PATHEXT kind (.js, .vbs, .ps1 ...) needs its own host program: not started
      throw shimError(candidate);
    }
  }
  return null;
}

function shimError(found: string): MorphError {
  return new MorphError(
    'ai-cli-shim',
    `${found} is a script that Windows can only start through a shell, and morph never starts programs through a shell. Install the CLI's native executable (an .exe on PATH), or install it with npm so that its .cmd shim points at a JavaScript file morph can run with Node.`,
  );
}

/** An npm cmd-shim: run its JavaScript target with Node (the shim's own node.exe when it has one), never cmd.exe. */
function fromShim(found: string, env: ResolveEnv): ResolvedExecutable {
  let text: string;
  try {
    text = readFileSync(found, 'utf8');
  } catch (error) {
    throw new MorphError('ai-cli-shim', `${found} could not be read to find the program it starts: ${error instanceof Error ? error.message : String(error)}`);
  }
  const m = /"%~?dp0%?\\([^"%\r\n]+\.(?:c|m)?js)"/i.exec(text);
  const parts = (m?.[1] ?? '').split(/[\\/]/).filter(Boolean);
  if (!parts.length || parts.includes('..')) throw shimError(found);
  const folder = dirname(found);
  const script = join(folder, ...parts);
  if (!isFile(script)) throw shimError(found);
  const localNode = join(folder, 'node.exe');
  return { file: isFile(localNode) ? localNode : env.nodePath, args: [script], found };
}

/** Ends the child and every process it started (Windows: taskkill /T; elsewhere: its process group). */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    const taskkill = win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    const r = spawnSync(taskkill, ['/pid', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore', timeout: 10_000 });
    if (r.status !== 0) child.kill('SIGKILL');
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // no such group (ESRCH): kill the child itself in case it was not a group leader
    child.kill('SIGKILL');
  }
}

export interface CliCallOptions {
  provider: CliProviderName;
  model?: string;
  timeoutMs?: number;
  /** tests only: the program to run in place of the vendor CLI */
  executable?: CliExecutable;
  /** for error messages: values to redact */
  redact: (text: string) => string;
}

/** Keeps the last `max` bytes of a growing text. */
function tail(text: string, max: number): string {
  return text.length > max ? text.slice(text.length - max) : text;
}

/**
 * One answer from a local official CLI: the prompt on stdin only, an argument array, `shell: false`, a fresh empty
 * working folder (so no project's hooks or MCP config there run), a bounded run that ends the whole process tree, a
 * cap on what is kept. Errors name the CLI; what it printed is redacted and cut short before it is shown.
 */
export async function completeCli(opts: CliCallOptions, system: string, user: string): Promise<string> {
  const spec = SPECS[opts.provider];
  if (opts.model !== undefined && !MODEL_ID.test(opts.model)) throw new MorphError('ai-no-model', `"${opts.model}" is not a model id ${spec.label} can be given (letters, digits and . _ : / @ ~ -, not starting with -).`);
  const prompt = `${system}\n\n${user}\n`;
  if (Buffer.byteLength(prompt, 'utf8') > MAX_CLI_PROMPT_BYTES) throw new MorphError('input-too-large', `The prompt is over ${MAX_CLI_PROMPT_BYTES / 1024 / 1024} MB; ${spec.label} is not asked.`);
  let file: string;
  let args: string[];
  if (opts.executable) {
    file = opts.executable.file;
    args = [...(opts.executable.args ?? []), ...spec.args(opts.model)];
  } else {
    const found = resolveExecutable(spec.bin, { platform: process.platform, path: process.env['PATH'] ?? process.env['Path'] ?? '', pathExt: process.env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD', nodePath: process.execPath });
    if (!found) throw new MorphError('ai-cli-missing', `${spec.label} ("${spec.bin}") was not found on PATH. Install it: ${spec.install}. Then sign in by running "${spec.bin}" once yourself; morph never reads or handles its login.`);
    file = found.file;
    args = [...found.args, ...spec.args(opts.model)];
  }
  const work = makeTempDir();
  try {
    return await runChild(spec, file, args, work.dir, prompt, opts);
  } finally {
    await work.dispose();
  }
}

function runChild(spec: CliSpec, file: string, args: string[], cwd: string, prompt: string, opts: CliCallOptions): Promise<string> {
  return new Promise<string>((resolvePromise, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(file, args, { shell: false, cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    } catch (error) {
      reject(new MorphError('ai-cli-missing', `${spec.label} could not be started (${opts.redact(error instanceof Error ? error.message : String(error))}). Install it: ${spec.install}.`));
      return;
    }
    const release = cleanup.add(`${spec.bin} child`, () => killTree(child), () => killTree(child));
    let stdout = '';
    let stdoutBytes = 0;
    let stderr = '';
    let settled = false;
    let stop: MorphError | null = null;
    const finish = (error: MorphError | null, value: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void release().catch(() => undefined);
      if (error) reject(error);
      else resolvePromise(value);
    };
    const timeoutMs = opts.timeoutMs ?? DEFAULT_CLI_TIMEOUT_MS;
    const timer = setTimeout(() => {
      stop = new MorphError('ai-cli-timeout', `${spec.label} did not answer within ${Math.round(timeoutMs / 1000)} s; it was stopped.`);
      killTree(child);
    }, timeoutMs);
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdoutBytes += Buffer.byteLength(chunk, 'utf8');
      if (stdoutBytes > MAX_CLI_STDOUT_BYTES) {
        if (!stop) stop = new MorphError('ai-cli-output', `${spec.label} printed more than ${MAX_CLI_STDOUT_BYTES / 1024 / 1024} MB; it was stopped.`);
        killTree(child);
        return;
      }
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr = tail(stderr + chunk, MAX_STDERR_BYTES);
    });
    // a child that exits before reading all of stdin closes the pipe: its exit code says what happened
    child.stdin?.on('error', (error: Error) => {
      if (!stop && !/EPIPE|EOF/.test(error.message)) stop = new MorphError('ai-cli-exit', `${spec.label}: the prompt could not be written to its input: ${opts.redact(error.message)}`);
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') finish(new MorphError('ai-cli-missing', `${spec.label} ("${spec.bin}") could not be started: the program was not found. Install it: ${spec.install}.`), '');
      else finish(new MorphError('ai-cli-exit', `${spec.label} could not be started: ${opts.redact(error.message)}`), '');
    });
    child.on('close', (code, signal) => {
      if (stop) return finish(stop, '');
      if (code !== 0) {
        const said = (stderr.trim() || stdout.trim()).split(/\r?\n/).slice(-4).join(' ');
        const meaning = code === null ? ` (stopped by ${signal ?? 'a signal'})` : (spec.exitMeaning[code] ?? '');
        return finish(new MorphError('ai-cli-exit', `${spec.label} exited with code ${code ?? 'none'}${meaning}${said ? `: ${opts.redact(said).slice(0, 400)}` : ''}. If it is not signed in, run "${spec.bin}" once yourself to sign in.`), '');
      }
      if (!stdout.trim()) return finish(new MorphError('ai-response', `${spec.label} printed no answer.`), '');
      finish(null, stdout);
    });
    child.stdin?.end(prompt, 'utf8');
  });
}

/** The executable name and install hint of a CLI provider (for docs and messages). */
export function cliInfo(name: CliProviderName): { bin: string; label: string; install: string } {
  const { bin, label, install } = SPECS[name];
  return { bin, label, install };
}

/** The arguments morph passes to a CLI provider (tests check that no prompt text is ever among them). */
export function cliArgs(name: CliProviderName, model?: string): string[] {
  return SPECS[name].args(model);
}
