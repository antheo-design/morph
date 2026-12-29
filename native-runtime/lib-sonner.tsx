import { isValidElement, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { toast as native, Toaster as NativeToaster } from 'sonner-native';
import { OverApp } from './lib-over-app';

/** `sonner` on sonner-native. Its Toaster goes once at the root of the app, and brings the root view its swipes need. */

type Id = string | number;
type NativeOptions = NonNullable<Parameters<typeof native>[1]>;
type Kind = (message: string, options?: NativeOptions) => Id;
/** Words, or markup, which stands in the Text that sonner-native makes for them. */
type Words = ReactNode | (() => ReactNode);
const inText = (words: Words): string => (typeof words === 'function' ? words() : words) as string;

/** A toast as `getToasts` and the handlers of one give it. */
export interface ToastT {
  id: Id;
  title?: Words;
  description?: Words;
}

interface Button {
  label: string;
  onClick: (event: { defaultPrevented: boolean; preventDefault: () => void }) => void;
}

export interface ExternalToast extends Omit<NativeOptions, 'onDismiss' | 'onAutoClose' | 'action' | 'cancel' | 'description'> {
  description?: Words;
  action?: Button | ReactNode;
  cancel?: Button | ReactNode;
  onDismiss?: (toast: ToastT) => void;
  onAutoClose?: (toast: ToastT) => void;
}

const shown = new Map<Id, ToastT>();
const isButton = (value: unknown): value is Button => typeof value === 'object' && value !== null && !isValidElement(value) && 'label' in value && 'onClick' in value;

/** Shows a toast, keeps it among those on screen until it goes, and has its buttons close it as they do on the web. */
function put(show: Kind, title: Words, { action, cancel, description, onDismiss, onAutoClose, ...options }: ExternalToast = {}): Id {
  let made: ToastT = { id: options.id ?? '', title, description };
  const gone = (tell?: (toast: ToastT) => void) => (): void => {
    shown.delete(made.id);
    tell?.(made);
  };
  const button = (value: Button | ReactNode): NativeOptions['action'] => {
    if (!isButton(value)) return value as ReactNode;
    const onClick = (): void => {
      const event = { defaultPrevented: false, preventDefault: () => void (event.defaultPrevented = true) };
      value.onClick(event);
      if (!event.defaultPrevented) native.dismiss(made.id);
    };
    return { label: value.label, onClick };
  };
  const id = show(inText(title), { ...options, ...(description === undefined ? {} : { description: inText(description) }), ...(action ? { action: button(action) } : {}), ...(cancel ? { cancel: button(cancel) } : {}), onDismiss: gone(onDismiss), onAutoClose: gone(onAutoClose) });
  made = { ...made, id };
  shown.set(id, made);
  return id;
}

const kind = (show: Kind) => (message: Words, options?: ExternalToast): Id => put(show, message, options);

type Said<Value> = ReactNode | ((value: Value) => ReactNode);

export interface PromiseData<Value> extends ExternalToast {
  loading?: ReactNode;
  success?: Said<Value>;
  error?: Said<unknown>;
  finally?: () => void;
}

let last = 0;

export const toast = Object.assign(kind(native), {
  message: kind(native),
  success: kind(native.success),
  info: kind(native.info),
  warning: kind(native.warning),
  error: kind(native.error),
  loading: kind(native.loading),
  custom(draw: ReactElement | ((id: Id) => ReactElement), options?: ExternalToast): Id {
    const id = options?.id ?? `custom ${++last}`;
    const drawn = typeof draw === 'function' ? draw(id) : draw;
    return put((_title, all) => native.custom(drawn, all), '', { ...options, id });
  },
  promise<Value>(work: Promise<Value> | (() => Promise<Value>), { loading = '', success = '', error = '', finally: after, ...options }: PromiseData<Value> = {}): Id {
    const promise = typeof work === 'function' ? work() : work;
    if (after) void promise.then(after, after);
    return put((title, all) => native.promise(promise, { ...all, loading: title, success: (value) => inText(typeof success === 'function' ? success(value) : success), error: (reason: unknown) => inText(typeof error === 'function' ? error(reason) : error) }), loading, options);
  },
  dismiss(id?: Id): Id | undefined {
    if (id === undefined) shown.clear();
    else shown.delete(id);
    return native.dismiss(id);
  },
  getToasts: (): ToastT[] => [...shown.values()],
});

export interface ToasterProps {
  id?: string;
  position?: 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
  theme?: string;
  richColors?: boolean;
  closeButton?: boolean;
  duration?: number;
  visibleToasts?: number;
  invert?: boolean;
  gap?: number;
  offset?: number | string;
  icons?: { success?: ReactNode; info?: ReactNode; warning?: ReactNode; error?: ReactNode; loading?: ReactNode };
  toastOptions?: { duration?: number; [option: string]: unknown };
  [prop: string]: unknown;
}

/** A phone has no room at the sides: toasts come at the top or the bottom. */
export function Toaster({ id, position = 'bottom-right', theme, richColors, closeButton, duration, visibleToasts, invert, gap, offset, icons, toastOptions: _options }: ToasterProps): ReactNode {
  const away = offset === undefined ? undefined : Number.parseFloat(String(offset));
  return (
    <NativeToaster
      ToasterOverlayWrapper={OverApp as ComponentType<{ children: ReactNode }>}
      id={id}
      position={position.startsWith('top') ? 'top-center' : 'bottom-center'}
      theme={theme === 'light' || theme === 'dark' ? theme : 'system'}
      richColors={richColors}
      closeButton={closeButton}
      duration={duration}
      visibleToasts={visibleToasts}
      invert={invert}
      gap={gap}
      offset={away}
      icons={icons}
    />
  );
}
