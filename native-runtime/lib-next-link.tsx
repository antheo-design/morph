import { Link, type Href } from 'expo-router';
import { use, type ReactNode, type Ref } from 'react';
import { unstable_TextAncestorContext as InsideText, type HostInstance } from 'react-native';
import { press, type PressEvent, type PressHandler } from './element-events';
import { viewProps } from './element-props';
import { OwnHistory } from './lib-own-router';
import { Part, resolved, type PartProps } from './lib-part';
import { IDLE } from './lib-state';
import { ScopedText, type MovingText } from './text-scope';

/** `next/link` on expo-router. A link to another site is opened by the phone's browser. */
export interface LinkProps extends PartProps {
  href: string | { pathname?: string; query?: Record<string, string | number | boolean>; hash?: string };
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean | null;
  shallow?: boolean;
  target?: string;
  rel?: string;
  ref?: Ref<HostInstance>;
}

/** Next's address object as the text expo-router reads. */
export function addressOf(href: LinkProps['href']): string {
  if (typeof href === 'string') return href;
  const query = Object.entries(href.query ?? {}).map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`).join('&');
  return `${href.pathname ?? ''}${query ? `?${query}` : ''}${href.hash ? `#${href.hash.replace(/^#/, '')}` : ''}`;
}

export default function NextLink({ href, replace, style, textStyle, scroll: _scroll, prefetch: _prefetch, shallow: _shallow, target: _target, rel: _rel, asChild: _child, ...props }: LinkProps): ReactNode {
  const own = use(OwnHistory);
  if (own) return <Pressed {...props} look={style} words={textStyle} onPress={() => own.go(addressOf(href), { replace })} />;
  return (
    <Link href={addressOf(href) as Href} replace={replace} asChild>
      <Pressed {...props} look={style} words={textStyle} />
    </Link>
  );
}

interface PressedProps extends Omit<PartProps, 'style' | 'textStyle'>, Pick<LinkProps, 'ref'> {
  look: PartProps['style'];
  words: PartProps['textStyle'];
  onPress?: (event: PressEvent) => void;
  style?: unknown;
  href?: unknown;
}

/** What is pressed. expo-router hands it `onPress`, and reads no style that is a list or a function, so its look comes by another name. */
function Pressed({ look, words, onPress, onClick, onState, moving, children, style: _style, href: _href, ...props }: PressedProps): ReactNode {
  // in a sentence it is some of the words
  if (!use(InsideText)) return <Part {...props} role="link" style={look} textStyle={words} moving={moving} onState={onState} onClick={onClick} act={onPress}>{children}</Part>;
  return <ScopedText {...viewProps(props)} role="link" onPress={press(onClick as PressHandler | undefined, onPress)} style={[resolved(look, IDLE), resolved(words, IDLE)] as MovingText}>{children}</ScopedText>;
}
