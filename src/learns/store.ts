import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { Diagnostic } from '../types.js';
import { errorMessage } from '../utils/errors.js';
import { toPosix } from '../utils/fs-safe.js';
import { packageVersion } from '../utils/version.js';
import { judge } from './obligations.js';
import { hashOf, readRule, type Rule } from './rule.js';

/** Where a project keeps what Morph learned in it, one file for each rule, to be committed with the code. */
export const RULES_FOLDER = '.morph/rules';
const LARGEST = 64 * 1024;
const MOST = 200;

export interface Loaded {
  rules: Rule[];
  /** rules that are not used, each with the reason */
  problems: Diagnostic[];
}

/**
 * The rules of a project. What a file says of its own proof is not believed: a rule is proved again the first time this
 * version of Morph meets it on this machine, and that is remembered in `cache`.
 */
export async function loadRules(root: string, options: { cache?: string; signal?: AbortSignal } = {}): Promise<Loaded> {
  const folder = join(root, RULES_FOLDER);
  const loaded: Loaded = { rules: [], problems: [] };
  if (!existsSync(folder)) return loaded;
  const files = readdirSync(folder).filter((f) => f.endsWith('.json')).sort();
  for (const name of files.slice(0, MOST)) {
    const path = join(folder, name);
    const file = toPosix(relative(root, path));
    const refuse = (message: string): void => void loaded.problems.push({ code: 'rule-not-used', severity: 'warning', message: `This learned rule is not used: ${message}`, file });
    try {
      if (statSync(path).size > LARGEST) {
        refuse('the file is too large for a rule.');
        continue;
      }
      const rule = readRule(JSON.parse(readFileSync(path, 'utf8')));
      if (loaded.rules.some((r) => r.name === rule.name)) refuse(`there is another one with the name ${rule.name}.`);
      else if (await isProved(rule, options)) loaded.rules.push(rule);
      else refuse(`${(await judge(rule, options.signal)).reason ?? 'it is not proved.'}`);
    } catch (error) {
      refuse(errorMessage(error));
    }
  }
  if (files.length > MOST) loaded.problems.push({ code: 'rule-not-used', severity: 'warning', message: `Only the first ${MOST} learned rules of ${files.length} are used.`, file: RULES_FOLDER });
  return loaded;
}

async function isProved(rule: Rule, { cache = join(tmpdir(), 'morph-rules'), signal }: { cache?: string; signal?: AbortSignal }): Promise<boolean> {
  const seen = join(cache, packageVersion(), hashOf(rule));
  if (existsSync(seen)) return true;
  if (!(await judge(rule, signal)).proved) return false;
  try {
    mkdirSync(join(cache, packageVersion()), { recursive: true });
    writeFileSync(seen, '');
  } catch {
    // it is proved again next time
  }
  return true;
}

/** Writes a rule that was accepted; the path it is at, from the root. */
export function keepRule(root: string, rule: Rule): string {
  const folder = join(root, RULES_FOLDER);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, `${rule.name}.json`);
  if (existsSync(path)) {
    const other = readRule(JSON.parse(readFileSync(path, 'utf8')));
    if (hashOf(other) !== hashOf(rule)) return keepRule(root, { ...rule, name: nextName(folder, rule.name) });
  }
  writeFileSync(path, `${JSON.stringify({ ...rule, proof: { hash: hashOf(rule), morph: packageVersion(), verdict: 'proved' } }, null, 2)}\n`);
  return toPosix(relative(root, path));
}

function nextName(folder: string, name: string): string {
  let i = 2;
  while (existsSync(join(folder, `${name}-${i}.json`))) i++;
  return `${name}-${i}`;
}
