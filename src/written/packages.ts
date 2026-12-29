/** Packages written out as React for the web, which the conversion then reads as a file of the project (index.ts). */

export interface WrittenPackage {
  /** the names the file gives; what else is asked for stays with the package */
  names: ReadonlySet<string>;
  /** the file has all the package gives, so `import * as` can be from it */
  whole: boolean;
  /** where the package has what it gives without React: whatever is asked for and is not in the file comes from there */
  neutral?: string;
  ending: 'ts' | 'tsx';
  code: string;
  /** the file is many things of which a component asks for one: only what is asked for is written out */
  inParts?: boolean;
}

export const written = (code: string, whole: boolean, ending: 'ts' | 'tsx', neutral?: string): WrittenPackage => {
  const names = new Set([...code.matchAll(/^export (?:(?:async )?function|const|class|interface|type) (\w+)/gm)].map((m) => m[1]!));
  for (const [, list = ''] of code.matchAll(/^export \{([^}]*)\}/gm)) for (const one of list.split(',')) names.add(one.trim().split(' as ').at(-1)!);
  if (/^export default /m.test(code)) names.add('default');
  names.delete('');
  return { names, whole, ending, ...(neutral ? { neutral } : {}), code: code.replace(/^\n/, '') };
};

/** js-cookie 3 */
const COOKIES = String.raw`
/** Cookies by their names, as js-cookie reads and writes them. */
export interface CookieAttributes {
  /** how many days it counts, or until when */
  expires?: number | Date;
  path?: string;
  domain?: string;
  secure?: boolean;
  sameSite?: 'strict' | 'Strict' | 'lax' | 'Lax' | 'none' | 'None';
  [property: string]: unknown;
}

const DAY = 86400000;
const encoded = (value: string): string => encodeURIComponent(value).replace(/%(2[346BF]|3[AC-F]|40|5[BDE]|60|7[BCD])/g, decodeURIComponent);
const decoded = (value: string): string => (value.startsWith('"') ? value.slice(1, -1) : value).replace(/(%[\dA-F]{2})+/gi, decodeURIComponent);
const named = (name: string): string => encodeURIComponent(name).replace(/%(2[346B]|5E|60|7C)/g, decodeURIComponent).replace(/[()]/g, escape);

function readCookies(): Record<string, string> {
  const all: Record<string, string> = {};
  for (const one of document.cookie ? document.cookie.split('; ') : []) {
    const at = one.indexOf('=');
    try {
      const name = decodeURIComponent(one.slice(0, at));
      if (!(name in all)) all[name] = decoded(one.slice(at + 1));
    } catch {
      // a cookie that is not written as text is passed over
    }
  }
  return all;
}

function readCookie(): Record<string, string>;
function readCookie(name: string): string | undefined;
function readCookie(name?: string): Record<string, string> | string | undefined {
  return name === undefined ? readCookies() : readCookies()[name];
}

function writeCookie(name: string, value: string, attributes: CookieAttributes = {}): string {
  const { expires, ...rest } = { path: '/', ...attributes };
  const until = typeof expires === 'number' ? new Date(Date.now() + expires * DAY) : expires;
  const said = Object.entries(rest).map(([key, one]) => (one ? '; ' + key + (one === true ? '' : '=' + String(one).split(';')[0]) : ''));
  const line = named(name) + '=' + encoded(value) + (until ? '; expires=' + until.toUTCString() : '') + said.join('');
  document.cookie = line;
  return line;
}

const Cookies = {
  get: readCookie,
  set: writeCookie,
  remove(name: string, attributes?: CookieAttributes): void {
    writeCookie(name, '', { ...attributes, expires: -1 });
  },
};

export default Cookies;
`;

/** react-textarea-autosize 8 */
const TEXTAREA = String.raw`
import type { ComponentPropsWithRef } from 'react';

export interface TextareaAutosizeProps extends ComponentPropsWithRef<'textarea'> {
  minRows?: number;
  maxRows?: number;
  onHeightChange?: (height: number, meta: { rowHeight: number }) => void;
  cacheMeasurements?: boolean;
}

/** A field as tall as its text, from its least rows to its most. */
export default function TextareaAutosize({ minRows = 1, maxRows, onHeightChange, cacheMeasurements, style, ...props }: TextareaAutosizeProps) {
  return <textarea {...props} rows={minRows} data-morph-most-rows={maxRows ?? 0} style={{ ...style, fieldSizing: 'content' }} />;
}
`;

/** react-intersection-observer 9 and later */
const IN_VIEW = String.raw`
import { useCallback, useEffect, useRef, useState, type ComponentPropsWithoutRef, type ElementType, type ReactNode } from 'react';

export interface IntersectionOptions {
  root?: Element | null;
  rootMargin?: string;
  scrollMargin?: string;
  threshold?: number | number[];
  triggerOnce?: boolean;
  skip?: boolean;
  initialInView?: boolean;
  fallbackInView?: boolean;
  trackVisibility?: boolean;
  delay?: number;
  onChange?: (inView: boolean, entry: IntersectionObserverEntry) => void;
}

export type InViewHookResponse = [(node?: Element | null) => void, boolean, IntersectionObserverEntry | undefined] & {
  ref: (node?: Element | null) => void;
  inView: boolean;
  entry?: IntersectionObserverEntry;
};

/** A ref for the element that is watched, and whether it is on the screen. */
export function useInView({ root, rootMargin, threshold = 0, triggerOnce = false, skip = false, initialInView, onChange }: IntersectionOptions = {}): InViewHookResponse {
  const [node, setNode] = useState<Element | null>(null);
  const [seen, setSeen] = useState<{ inView: boolean; entry?: IntersectionObserverEntry }>({ inView: !!initialInView });
  const told = useRef(onChange);
  const last = useRef(initialInView);
  const steps = [threshold].flat().join(' ');
  useEffect(() => {
    told.current = onChange;
  });
  useEffect(() => {
    if (!node || skip) return;
    const least = steps.split(' ').map(Number);
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const inView = entry.isIntersecting && least.some((share) => entry.intersectionRatio >= share);
          const before = last.current;
          last.current = inView;
          if (before === undefined && !inView) continue;
          setSeen({ inView, entry });
          told.current?.(inView, entry);
          if (inView && triggerOnce) observer.disconnect();
        }
      },
      { root, rootMargin, threshold: least },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, root, rootMargin, steps, triggerOnce, skip]);
  const had = useRef(false);
  useEffect(() => {
    if (node) {
      had.current = true;
    } else if (had.current) {
      had.current = false;
      if (triggerOnce || skip) return;
      last.current = initialInView;
      setSeen({ inView: !!initialInView });
    }
  }, [node, triggerOnce, skip, initialInView]);
  const ref = useCallback((next?: Element | null) => setNode(next ?? null), []);
  const { inView, entry } = seen;
  return Object.assign([ref, inView, entry] as [typeof ref, boolean, IntersectionObserverEntry | undefined], { ref, inView, entry });
}

export interface InViewProps extends IntersectionOptions, Omit<ComponentPropsWithoutRef<'div'>, 'children' | 'onChange'> {
  as?: ElementType;
  children?: ReactNode | ((state: { inView: boolean; entry?: IntersectionObserverEntry; ref: (node?: Element | null) => void }) => ReactNode);
}

/** The same as a component: around what it is given, or for a function that draws it. */
export function InView({ as: Tag = 'div', children, root, rootMargin, scrollMargin, threshold, triggerOnce, skip, initialInView, fallbackInView, trackVisibility, delay, onChange, ...props }: InViewProps) {
  const { ref, inView, entry } = useInView({ root, rootMargin, threshold, triggerOnce, skip, initialInView, onChange });
  if (typeof children === 'function') return children({ inView, entry, ref });
  return <Tag {...props} ref={ref}>{children}</Tag>;
}
`;

/** The parts of formik that are elements of a page; its state and its hooks ask for nothing of one. */
const FORMIK = String.raw`
import { useFormikContext } from 'formik';
import { useEffect, type ComponentPropsWithRef, type ComponentType, type ElementType, type ReactNode } from 'react';

type Children = ReactNode | ((bag: any) => ReactNode);

export interface FieldAttributes extends Omit<ComponentPropsWithRef<'input'>, 'children' | 'name' | 'value'> {
  name: string;
  value?: any;
  /** an input, a textarea, a select, or a component that takes what the field gives */
  as?: string | ComponentType<any>;
  component?: string | ComponentType<any>;
  children?: Children;
  render?: (bag: any) => ReactNode;
  validate?: (value: any) => undefined | string | Promise<any>;
  innerRef?: any;
  shouldUpdate?: unknown;
  rows?: number;
  [more: string]: any;
}

/** A field of the form around it, by its name. */
export function Field({ name, validate, as, component, children, render, innerRef, shouldUpdate, className, ...props }: FieldAttributes) {
  const { validate: _all, validationSchema: _schema, ...form } = useFormikContext<any>();
  const { registerField, unregisterField } = form;
  useEffect(() => {
    registerField(name, { validate });
    return () => unregisterField(name);
  }, [registerField, unregisterField, name, validate]);
  const field = form.getFieldProps({ name, type: props.type, value: props.value, as, multiple: props.multiple });
  const draw = render ?? (typeof children === 'function' ? children : undefined);
  if (draw) return draw({ field, form, meta: form.getFieldMeta(name) });
  if (component && typeof component !== 'string') {
    const Given = component;
    return <Given field={field} form={form} {...props} className={className}>{children as ReactNode}</Given>;
  }
  if (!component && as && typeof as !== 'string') {
    const Given = as;
    return <Given {...field} {...props} className={className}>{children as ReactNode}</Given>;
  }
  const tag = component ?? as;
  const { type, placeholder, disabled, required, id, onChange = field.onChange, onBlur = field.onBlur, readOnly, autoFocus, style } = props;
  const label = props['aria-label'];
  if (tag === 'select') return <select ref={innerRef} id={id} name={name} value={field.value} multiple={field.multiple} onChange={onChange} onBlur={onBlur} disabled={disabled} required={required} aria-label={label} className={className} style={style}>{children as ReactNode}</select>;
  if (tag === 'textarea') return <textarea ref={innerRef} id={id} name={name} value={field.value} onChange={onChange} onBlur={onBlur} placeholder={placeholder} rows={props.rows} maxLength={props.maxLength} disabled={disabled} required={required} readOnly={readOnly} autoFocus={autoFocus} aria-label={label} className={className} style={style} />;
  return (
    <input
      ref={innerRef} id={id} name={name} type={type} value={field.value} checked={field.checked} onChange={onChange} onBlur={onBlur} placeholder={placeholder} disabled={disabled} required={required} readOnly={readOnly}
      autoFocus={autoFocus} autoComplete={props.autoComplete} inputMode={props.inputMode} maxLength={props.maxLength} min={props.min} max={props.max} step={props.step} aria-label={label} className={className} style={style}
    />
  );
}

export { Field as FastField };

/** The form itself: it submits and resets the values around it. */
export function Form({ action, ...props }: ComponentPropsWithRef<'form'>) {
  const { handleReset, handleSubmit } = useFormikContext<any>();
  return <form onSubmit={handleSubmit} onReset={handleReset} {...props} />;
}

export interface ErrorMessageProps {
  name: string;
  id?: string;
  className?: string;
  component?: ElementType;
  children?: (message: string) => ReactNode;
  render?: (message: string) => ReactNode;
}

/** What is wrong with a field, once it was left. */
export function ErrorMessage({ name, component, children, render, ...props }: ErrorMessageProps) {
  const { error, touched } = useFormikContext<any>().getFieldMeta(name);
  if (!touched || !error) return null;
  const draw = render ?? children;
  if (draw) return draw(error);
  if (!component) return error;
  const Given = component;
  return <Given {...props}>{error}</Given>;
}
`;

/** The theme of styled-components and of Emotion; the components they make are read by themselves (styled.ts). */
const THEME = String.raw`
import { createContext, useContext, type ComponentType, type ReactNode } from 'react';

/** What an app says of its theme with a declaration of its own. */
export interface DefaultTheme {
  [name: string]: any;
}

export const ThemeContext = createContext<any>({});

/** The theme the components inside are drawn with; a function makes it of the one around. */
export function ThemeProvider({ theme, children }: { theme: any; children?: ReactNode }) {
  const around = useContext(ThemeContext);
  return <ThemeContext.Provider value={typeof theme === 'function' ? theme(around) : { ...around, ...theme }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): any {
  return useContext(ThemeContext);
}

export function withTheme(Component: ComponentType<any>) {
  return function WithTheme(props: any) {
    return <Component theme={useTheme()} {...props} />;
  };
}
`;

export const WRITTEN: ReadonlyMap<string, WrittenPackage> = new Map([
  ['js-cookie', written(COOKIES, true, 'ts')],
  ['react-textarea-autosize', written(TEXTAREA, true, 'tsx')],
  ['react-intersection-observer', written(IN_VIEW, false, 'tsx')],
  ['formik', written(FORMIK, false, 'tsx')],
  ['styled-components', written(THEME, false, 'tsx')],
  ['@emotion/react', written(THEME, false, 'tsx')],
]);
