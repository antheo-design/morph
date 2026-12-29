import { router, Unmatched, useIsFocused, type Href } from 'expo-router';
import { Component, useEffect, useRef, type ComponentType, type ReactNode } from 'react';

/**
 * Next's `redirect()` and `notFound()`: they end the component that calls them, so the code after
 * `if (!user) redirect('/login')` never runs without a user. They do that by throwing; `leaves` puts what catches it
 * around the component, and goes to the address or shows the screen for one that is not there.
 */

export const RedirectType = { push: 'push', replace: 'replace' } as const;
export type RedirectType = (typeof RedirectType)[keyof typeof RedirectType];

/** where to go; null for nowhere, as there is no such page */
type Way = { href: string; type: RedirectType } | null;

class Redirected extends Error {
  readonly way: Way;

  constructor(way: Way) {
    super(`${way ? `redirect to ${way.href}` : 'not found'}: nothing around the component that calls it catches it`);
    this.way = way;
  }
}

export function redirect(href: string, type: RedirectType = 'replace'): never {
  throw new Redirected({ href, type });
}

export const permanentRedirect = redirect;

export function notFound(): never {
  throw new Redirected(null);
}

/** The same for a handler or an effect, where nothing catches what is thrown: it goes at once, and its caller returns. */
export function leaveFor(href: string, type: RedirectType = 'replace'): undefined {
  router[type](href as Href);
  return undefined;
}

class Leaves extends Component<{ children?: ReactNode }, { left: { way: Way } | null }> {
  override state: { left: { way: Way } | null } = { left: null };

  static getDerivedStateFromError(error: unknown): { left: { way: Way } } {
    if (error instanceof Redirected) return { left: { way: error.way } };
    throw error;
  }

  private readonly back = (): void => this.setState({ left: null });

  override render(): ReactNode {
    const { left } = this.state;
    if (!left) return this.props.children;
    return left.way ? <Gone way={left.way} back={this.back} /> : <Unmatched />;
  }
}

/** Goes there once the screen is the one in front; when the person comes back to it, the component is tried again. */
function Gone({ way, back }: { way: NonNullable<Way>; back: () => void }): ReactNode {
  const isInFront = useIsFocused();
  const at = useRef<'here' | 'going' | 'away'>('here');
  useEffect(() => {
    if (at.current === 'here' && isInFront) {
      at.current = 'going';
      leaveFor(way.href, way.type);
    } else if (at.current === 'going' && !isInFront) at.current = 'away';
    else if (at.current === 'away' && isInFront) back();
  }, [isInFront, way, back]);
  return null;
}

export function leaves<Props extends object>(Screen: ComponentType<Props>): ComponentType<Props> {
  function Leaving(props: Props): ReactNode {
    return <Leaves><Screen {...props} /></Leaves>;
  }
  // what the component carries (`Card.Title = …`) stays on it, but not what makes it one of memo or forwardRef
  const { $$typeof: _kind, type: _type, compare: _compare, render: _render, ...own } = Screen as ComponentType<Props> & Record<string, unknown>;
  return Object.assign(Leaving, own);
}
