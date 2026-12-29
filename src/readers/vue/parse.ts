import type * as t from '@babel/types';
import { parse as parseSfc, type SFCBlock, type SFCDescriptor, type SFCScriptBlock } from '@vue/compiler-sfc';
import { parseStatements } from '../../form/live/script.js';
import type { At } from '../../form/types.js';
import type { Report } from './report.js';

/** The text of a `.vue` file, taken apart by Vue's own parser. */
export interface VueFile {
  descriptor: SFCDescriptor;
  /** the plain `<script>`, if any */
  script: t.Statement[];
  /** `<script setup>`, or null when the file has none */
  setup: t.Statement[] | null;
  typescript: boolean;
}

const SCRIPT_LANGUAGES = new Set(['js', 'ts', 'jsx', 'tsx']);

export function parseVueFile(code: string, report: Report): VueFile {
  const { descriptor, errors } = parseSfc(code, { filename: report.file, sourceMap: false, ignoreEmpty: false });
  for (const error of errors) {
    const start = 'loc' in error ? error.loc?.start : undefined;
    report.lose('vue-syntax', `Vue cannot parse this file: ${error.message.replace(/\.$/, '')}.`, place(report.file, start?.line ?? 1, (start?.column ?? 1) - 1));
  }
  const statements = (block: SFCScriptBlock | null): t.Statement[] => (block ? parseBlock(block, report) : []);
  const script = statements(descriptor.script);
  return {
    descriptor,
    script,
    setup: descriptor.scriptSetup ? statements(descriptor.scriptSetup) : null,
    typescript: [descriptor.script, descriptor.scriptSetup].some((b) => b?.lang === 'ts' || b?.lang === 'tsx'),
  };
}

function parseBlock(block: SFCScriptBlock, report: Report): t.Statement[] {
  const at = blockAt(block, report.file);
  if (block.src) {
    report.lose('vue-block-src', `This block's code is in another file (${block.src}); write it in the component to have it read.`, at);
    return [];
  }
  const language = block.lang ?? 'js';
  if (!SCRIPT_LANGUAGES.has(language)) {
    report.lose('vue-script-language', `The script is written in ${language}, which this reader does not know.`, at);
    return [];
  }
  return parseStatements(block.content, language, block.loc.start, report, at);
}

export function blockAt(block: SFCBlock, file: string): At {
  const { start, end } = block.loc;
  return { file, line: start.line, column: start.column - 1, endLine: end.line, endColumn: end.column - 1 };
}

function place(file: string, line: number, column: number): At {
  return { file, line, column, endLine: line, endColumn: column };
}
