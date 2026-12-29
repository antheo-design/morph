import { cubicBezier, linear, steps } from 'react-native-reanimated';

type Curve = 'linear' | 'ease' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'step-start' | 'step-end' | ReturnType<typeof cubicBezier> | ReturnType<typeof linear> | ReturnType<typeof steps>;
type Jump = 'jump-start' | 'start' | 'jump-end' | 'end' | 'jump-none' | 'jump-both';

const NAMED = /^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end)$/;
const JUMP = /^(?:jump-)?(?:start|end)$|^jump-(?:none|both)$/;

const kept = new Map<string, Curve>();

const share = (text: string): number => (text.endsWith('%') ? Number.parseFloat(text) / 100 : Number(text));

function read(text: string): Curve {
  if (NAMED.test(text)) return text as Curve;
  const [, name, inside = ''] = /^([a-z-]+)\((.*)\)$/s.exec(text) ?? [];
  const parts = inside.split(',').map((part) => part.trim());
  if (name === 'cubic-bezier') {
    const [a, b, c, d] = parts.map(Number);
    if (parts.length === 4 && [a, b, c, d].every(Number.isFinite)) return cubicBezier(a ?? 0, b ?? 0, c ?? 1, d ?? 1);
  }
  if (name === 'steps') {
    const count = Number(parts[0]);
    if (Number.isInteger(count) && count > 0) return steps(count, parts[1] !== undefined && JUMP.test(parts[1]) ? (parts[1] as Jump) : 'end');
  }
  if (name === 'linear') {
    const points = parts.map((part): number | [number, ...`${number}%`[]] => {
      const words = part.split(/\s+/);
      const at = words.filter((word): word is `${number}%` => word.endsWith('%'));
      const value = share(words.find((word) => !word.endsWith('%')) ?? '0');
      return at.length ? [value, ...at] : value;
    });
    if (points.length > 1) return linear(...points);
  }
  // `ease` is what CSS takes when nothing is said, or nothing it can read
  return 'ease';
}

/** A curve of CSS that is only known when the app runs, `var(--ease)`, as Reanimated takes it. */
export function cssEase(value: string | number | null | undefined): Curve {
  const text = String(value ?? '').trim().toLowerCase();
  let curve = kept.get(text);
  if (!curve) kept.set(text, (curve = read(text)));
  return curve;
}
