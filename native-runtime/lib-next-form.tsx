import type { ReactNode } from 'react';
import { Form, type FormProps, type Going } from './form-form';
import type { FormEntries } from './form-scope';
import { addressFrom, go } from './lib-routes';

export interface NextFormProps extends FormProps {
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean | null;
}

/** What `<Form action="/search">` of `next/form` does when it is sent: it goes there, with what the fields hold behind the question mark. */
export function sendTo(address: string, replace = false): Going {
  const send = (data: FormEntries): void => {
    const query = [...data.entries()].flatMap(([name, value]) => (typeof value === 'string' ? [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`] : [])).join('&');
    go(`${addressFrom('/', address)}${query && `?${query}`}`, { replace });
  };
  return Object.assign(send, { isAddress: true as const });
}

export default function NextForm({ action, replace = false, scroll: _scroll, prefetch: _prefetch, ...props }: NextFormProps): ReactNode {
  return <Form {...props} action={typeof action === 'string' ? sendTo(action, replace) : action} />;
}
