import { savedAs } from './browser-storage';

/** Until when a cookie counts, in milliseconds, and its value: what is saved of one that outlives the app. */
const kept = savedAs('cookie:');
/** Those without an age, which a browser forgets when it closes. */
const untilClosed = new Map<string, string>();

/** The end a cookie is given. `max-age` counts before `expires`; without either it ends with the app. */
function endOf(attributes: readonly string[]): number | null {
  const said = (name: string): string | undefined => attributes.find((one) => one.toLowerCase().startsWith(`${name}=`))?.slice(name.length + 1);
  const age = said('max-age');
  if (age !== undefined && /^-?\d+$/.test(age)) return Date.now() + Number(age) * 1000;
  const date = Date.parse(said('expires') ?? '');
  return Number.isNaN(date) ? null : date;
}

/** `document.cookie`: assigning sets one cookie, reading gives them all. They stay on the phone: no server is sent them. */
export const cookies = {
  get text(): string {
    const saved = Array.from({ length: kept.length }, (_, i) => kept.key(i) ?? '').flatMap((name) => {
      const [, end, value] = /^(\d+) ([^]*)$/.exec(kept.getItem(name) ?? '') ?? [];
      return value !== undefined && Number(end) > Date.now() ? [[name, value] as const] : [];
    });
    return [...saved, ...untilClosed].map(([name, value]) => (name ? `${name}=${value}` : value)).join('; ');
  },
  set text(line: string) {
    const [pair = '', ...attributes] = String(line).split(';').map((part) => part.trim());
    const at = pair.indexOf('=');
    const [name, value] = at < 0 ? ['', pair] : [pair.slice(0, at).trim(), pair.slice(at + 1).trim()];
    const end = endOf(attributes);
    untilClosed.delete(name);
    if (end !== null && end > Date.now()) kept.setItem(name, `${end} ${value}`);
    else kept.removeItem(name);
    if (end === null) untilClosed.set(name, value);
  },
};
