/**
 * `typescript` for the browser build. TypeScript's own checker (the type oracle, ir/oracle.ts) would need the whole
 * compiler plus lib.dom.d.ts and React's types, several megabytes, so it is left out: every use of `ts` throws, the
 * oracle catches that and answers "unknown", and morph falls back to the types the source writes down.
 */
const missing = (): never => {
  throw new Error('TypeScript is not bundled in the browser build of morph');
};

const ts: unknown = new Proxy(missing, {
  get: (_target, key) => (key === Symbol.toPrimitive || key === 'then' ? undefined : missing()),
  apply: missing,
  construct: missing,
});

export default ts;
