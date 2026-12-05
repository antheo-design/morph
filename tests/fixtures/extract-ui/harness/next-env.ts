// Test-only: Next's client modules read `process.env` flags at load; a browser page without a bundler's process shim
// gets an empty one, set before next/navigation is first evaluated (this module is imported first).
const scope = globalThis as { process?: { env: Record<string, string | undefined> } };
scope.process ??= { env: {} };
export {};
