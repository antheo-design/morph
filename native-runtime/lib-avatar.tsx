import { createContext, use, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Image, type ImageStyle, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Part, resolved, type PartProps } from './lib-part';
import { IDLE } from './lib-state';

/** Radix Avatar: the picture once it has loaded, the fallback until then and when it cannot. */

type Status = 'loading' | 'loaded' | 'error';
const Around = createContext<{ status: Status; set: (status: Status) => void }>({ status: 'loading', set: () => undefined });

export function Root({ children, ...props }: PartProps): ReactNode {
  const [status, set] = useState<Status>('loading');
  return (
    <Around value={{ status, set }}>
      <Part {...props}>{children}</Part>
    </Around>
  );
}

export interface ImageProps extends Omit<PartProps, 'children' | 'textStyle' | 'ref'> {
  src?: string;
  alt?: string;
  onLoadingStatusChange?: (status: Status) => void;
}

function Image_({ src, alt, style, onLoadingStatusChange, ...props }: ImageProps): ReactNode {
  const { set } = use(Around);
  // what is known of a picture is known of its address: another one starts again
  const [seen, see] = useState<{ src: string | undefined; status: Status }>({ src, status: 'loading' });
  if (seen.src !== src) see({ src, status: 'loading' });
  const status = !src ? 'error' : seen.src === src ? seen.status : 'loading';
  const tell = useRef(onLoadingStatusChange);
  useLayoutEffect(() => {
    tell.current = onLoadingStatusChange;
  });
  useLayoutEffect(() => {
    set(status);
    tell.current?.(status);
  }, [status, set]);
  if (!src || status === 'error') return null;
  return (
    <Image
      key={src}
      testID={props['data-testid'] as string | undefined}
      source={{ uri: src }}
      accessibilityLabel={alt}
      accessible={!!alt}
      onLoad={() => see({ src, status: 'loaded' })}
      onError={() => see({ src, status: 'error' })}
      // it loads out of sight, over the fallback
      style={[{ width: '100%', height: '100%' }, resolved<ViewStyle | TextStyle>(style, IDLE) as StyleProp<ImageStyle>, status === 'loaded' ? null : { position: 'absolute', opacity: 0 }]}
    />
  );
}

export { Image_ as Image };

export function Fallback({ delayMs: _delay, ...props }: PartProps & { delayMs?: number }): ReactNode {
  return use(Around).status === 'loaded' ? null : <Part {...props} />;
}

// the names Radix also gives them
export { Root as Avatar, Fallback as AvatarFallback, Image_ as AvatarImage };
