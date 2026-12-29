import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import type { CompileOptions, InteractionState, VerifyStep } from '../types.js';
import { providerName, type ProviderName } from '../ai/provider.js';
import { errorMessage, MorphError } from '../utils/errors.js';
import { toPosix } from '../utils/fs-safe.js';
import { checkSteps } from '../verify/steps.js';
import { listed } from './args.js';
import { specOf, type CommandName, type Values } from './table.js';
import { nearest } from './words.js';

/** One use of the command line, with its options checked. */
export interface Run {
  command: CommandName;
  input: string;
  others: string[];
  values: Values;
  /** prints the result: the data with `--json`, else the text */
  print: (data: unknown, text: string | readonly string[]) => void;
  /** says something beside the result, on standard error */
  note: (line: string) => void;
}

/** Does what was asked, and gives back the exit code. */
export type Command = (run: Run) => Promise<number>;

/**
 * Looks at everything that was typed before the command itself is loaded, which takes as long as the compiler is large.
 * A command reads its options again when it runs; it can count on them being right.
 */
export function check({ command, input, values }: Pick<Run, 'command' | 'input' | 'values'>): void {
  listed('target', values.target, specOf(command).targets ?? []);
  timeoutOf(values['file-timeout']);
  portOf(values.port);
  renderOptionsOf(values);
  scriptOf(values);
  if (values.provider !== undefined || values.ai) modelOf(values);
  if (command === 'batch' || command === 'publish') theFolder({ command, input });
  // add takes an address too, and says itself what is wrong with a file
  else if (command !== 'add' && command !== 'mcp') theFile({ command, input });
}

/** The file a command is for, which has to be there and be one file. */
export function theFile({ command, input }: Pick<Run, 'command' | 'input'>): string {
  const found = statSync(resolve(input), { throwIfNoEntry: false });
  if (found?.isDirectory()) throw new MorphError('bad-arguments', `${input} is a folder, and ${command} takes one file.${command === 'convert' ? ` "antheo-morph batch ${input}" converts every component in it.` : ''}`);
  if (found) return input;
  const beside = near(input);
  throw new MorphError('not-found', `File not found: ${input}.${beside ? ` Did you mean ${beside}?` : ''}`);
}

/** The folder a command is for. */
export function theFolder({ command, input }: Pick<Run, 'command' | 'input'>): string {
  const found = statSync(resolve(input), { throwIfNoEntry: false });
  if (!found) throw new MorphError('not-found', `No such folder: ${input}`);
  if (!found.isDirectory()) throw new MorphError('bad-arguments', `${input} is a file, and ${command} takes a folder.${command === 'batch' ? ` "antheo-morph convert ${input}" converts one file.` : ''}`);
  return input;
}

/** The file in the same folder that was likely meant: the same name with another ending, or nearly the same name. */
export function near(input: string): string | null {
  let names: string[];
  try {
    names = readdirSync(dirname(resolve(input))).filter((name) => /\.(?:[jt]sx?|vue|svelte|morph)$/.test(name));
  } catch {
    return null;
  }
  const bare = (name: string): string => basename(name, extname(name)).toLowerCase();
  const name = names.find((n) => bare(n) === bare(input)) ?? nearest(basename(input), names);
  return name ? toPosix(join(dirname(input), name)) : null;
}

/** An option that takes a JSON object. */
export function jsonObject(flag: string, value: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    // PowerShell takes the double quotes out of '{"label":"Hi"}' on its way to a program
    const quotes = /^\{\s*[A-Za-z_$]/.test(value) ? ' The quotes around the names are gone: in Windows PowerShell write \'{\\"label\\":\\"Hi\\"}\'.' : '';
    throw new MorphError('bad-arguments', `--${flag} is not valid JSON: ${errorMessage(error)}.${quotes}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new MorphError('bad-arguments', `--${flag} takes a JSON object, such as '{"label":"Hi"}'.`);
  return parsed as Record<string, unknown>;
}

/** `--steps`: read and checked before anything renders. */
export function readSteps(file: string): VerifyStep[] {
  let text: string;
  try {
    text = readFileSync(resolve(file), 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    throw new MorphError('bad-steps', `--steps: cannot read ${file}: ${errorMessage(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new MorphError('bad-steps', `--steps: ${file} is not valid JSON: ${errorMessage(error)}`);
  }
  if (!Array.isArray(parsed)) throw new MorphError('bad-steps', `--steps: ${file} must hold a JSON array of steps.`);
  // the file's content is untrusted until checkSteps has passed; it checks every field it relies on
  const steps: VerifyStep[] = parsed;
  try {
    checkSteps(steps);
  } catch (error) {
    throw new MorphError('bad-steps', `--steps: ${file}, ${errorMessage(error)}`);
  }
  return steps;
}

export function timeoutOf(value: string | undefined): { fileTimeoutMs?: number } {
  if (value === undefined) return {};
  if (!/^\d+$/.test(value) || Number(value) <= 0) throw new MorphError('bad-arguments', `--file-timeout takes a whole number of milliseconds above 0, not "${value}".`);
  return { fileTimeoutMs: Number(value) };
}

export function portOf(value: string | undefined): { port?: number } {
  if (value === undefined) return {};
  const port = /^\d{1,5}$/.test(value) ? Number(value) : NaN;
  if (!(port >= 1 && port <= 65535)) throw new MorphError('bad-arguments', `--port takes a port from 1 to 65535, not "${value}".`);
  return { port };
}

/** The options of a conversion, for every command that converts. */
export function compileOptionsOf(values: Values): CompileOptions {
  return {
    ...(values['no-typecheck'] ? { typecheck: false } : {}),
    ...(values.bridge ? { bridge: true } : {}),
    ...(values.fonts ? { fonts: true } : {}),
    ...(values['extract-ui'] ? { extractUi: true } : {}),
    ...(values['no-web-view'] ? { webViews: false } : {}),
    ...(values['ios-filters'] ? { iosFilters: true } : {}),
    ...(values['own-build'] ? { ownBuild: true } : {}),
  };
}

export interface RenderOptions {
  exportName?: string;
  props?: Record<string, unknown>;
  states?: InteractionState[];
  executablePath?: string;
}

/** How a component is shown in the browser, for verify, gate and the browser check of assisted mode. */
export function renderOptionsOf(values: Values): RenderOptions {
  const states = listed('states', values.states, ['idle', 'hover', 'active'] as const);
  return {
    ...(values.export ? { exportName: values.export } : {}),
    ...(values.props ? { props: jsonObject('props', values.props) } : {}),
    ...(states ? { states } : {}),
    ...(values.chrome ? { executablePath: values.chrome } : {}),
  };
}

/** Which model is asked, looked at before any work, so a typing mistake never goes to another provider. */
export function modelOf(values: Values): { provider: ProviderName; model?: string } {
  return { provider: providerName(values.provider ?? 'anthropic'), ...(values.model ? { model: values.model } : {}) };
}

/** `--steps`, `--auto-steps`: a script that is given, or one that is found on the page. */
export function scriptOf(values: Values): { steps?: VerifyStep[]; autoSteps?: true } {
  if (values['auto-steps'] && values.steps !== undefined) throw new MorphError('bad-arguments', '--auto-steps discovers a script and --steps gives one: use one of them.');
  return { ...(values.steps === undefined ? {} : { steps: readSteps(values.steps) }), ...(values['auto-steps'] ? { autoSteps: true as const } : {}) };
}
