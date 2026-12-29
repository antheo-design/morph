/**
 * What only an app that is built by itself has (`npx expo run:ios`, EAS Build): Expo Go holds a fixed set of native
 * modules. The output is written so that it runs there too, without what is missing. `ownBuild` says that the app is built.
 */
const ONLY = 'only in a build of your own (`npx expo run:ios` or `run:android`): Expo Go does not have';

/** `what` works with `name` in the app, and what is there without it. */
export const inOwnBuild = (what: string, name: string, without: string): string => `${what} ${ONLY} ${name}, and ${without}.`;

/** A message as it is for an app that has a build of its own; null for one that says something else. */
export function withOwnBuild(message: string): string | null {
  const at = message.indexOf(` ${ONLY} `);
  return at === -1 ? null : `${message.slice(0, at)}, through ${message.slice(at + ONLY.length + 2).split(', and ')[0] ?? ''}.`;
}
