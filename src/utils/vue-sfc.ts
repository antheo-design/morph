import { parse, parseCache, type SFCParseOptions, type SFCParseResult } from '@vue/compiler-sfc';

/**
 * @vue/compiler-sfc's parse, without what it keeps: the last 500 components parsed, each with its syntax trees and its
 * source map (2 to 4 MB apiece for converted files), which takes a long batch past a gigabyte. Nothing is lost: a
 * component whose check is known is not parsed again (see validateFiles), and a bundle parses each file once.
 */
export function parseSfc(source: string, options: SFCParseOptions): SFCParseResult {
  try {
    return parse(source, options);
  } finally {
    parseCache.clear();
  }
}

/**
 * Vue's template parser keeps the options it was last given, among them an error callback that reaches everything its
 * caller had in scope (after a type check, that check's files and its TypeScript program's). Parsing nothing lets go of it.
 */
export function resetTemplateParser(): void {
  parseSfc('<template />', {});
}
