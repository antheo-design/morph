/** An expected failure with a stable code, safe to show to users (it never carries secrets). */
export class MorphError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'MorphError';
    this.code = code;
  }
}

/** Code that cannot be read: what is wrong with it, and where. */
export class ParseError extends MorphError {
  readonly problem: string;
  readonly at: { line: number; column: number } | null;
  constructor(problem: string, file: string, at: ParseError['at']) {
    super('parse-error', `${file}${at ? `:${at.line}:${at.column}` : ''}: ${problem}`);
    this.name = 'ParseError';
    this.problem = problem;
    this.at = at;
  }
}

/** The message of anything thrown, without its stack. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** What is said of a file that could not be used: its place stands beside the message and not in it. */
export function fileProblem(error: MorphError, file: string): { code: string; severity: 'error'; message: string; file: string; line?: number } {
  const at = error instanceof ParseError ? error.at : null;
  const message = error instanceof ParseError ? `${error.problem}${at ? ` (column ${at.column})` : ''}` : error.message;
  return { code: error.code, severity: 'error', message, file, ...(at ? { line: at.line } : {}) };
}
