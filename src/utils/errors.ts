/** An expected failure with a stable code, safe to show to users (it never carries secrets). */
export class MorphError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'MorphError';
    this.code = code;
  }
}

/** The message of anything thrown, without its stack. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
