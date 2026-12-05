/**
 * `prettier` for the browser build: its standalone build with the plugins morph's output needs (Babel and estree for
 * scripts, HTML for Vue single-file components, PostCSS for their <style>). Plugins are passed on every call, since
 * the standalone build has none of its own.
 *
 * TypeScript is parsed with Babel's TypeScript parser (`babel-ts`) rather than Prettier's `typescript` plugin, which
 * is three times the size; they print the same code. Vue templates need Babel anyway, for their expressions.
 */
import * as standalone from 'prettier/standalone';
import * as estree from 'prettier/plugins/estree';
import * as babel from 'prettier/plugins/babel';
import * as html from 'prettier/plugins/html';
import * as postcss from 'prettier/plugins/postcss';
import type { Options } from 'prettier';

/** TypeScript as a language Babel parses: a Vue `<script lang="ts">` is found by its language, and formats too. */
const typescript = { languages: [{ name: 'TypeScript', parsers: ['babel-ts'], extensions: ['.ts', '.mts', '.cts', '.tsx'], aliases: ['ts'] }] };

const plugins = [estree, babel, html, postcss, typescript] as NonNullable<Options['plugins']>;

export function format(source: string, options: Options = {}): Promise<string> {
  const parser = options.parser === 'typescript' ? 'babel-ts' : options.parser;
  return standalone.format(source, { ...options, ...(parser ? { parser } : {}), plugins });
}

export default { format };
