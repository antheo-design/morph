import { lazy, Suspense, type AnchorHTMLAttributes, type ComponentType, type ImgHTMLAttributes, type ReactNode } from 'react';

/** What a page in a web view uses of Next.js, where there is no Next.js: the plain tags its components end in. */

/** What importing an image file gives: Next.js knows its size too. */
interface Picture {
  src: string;
  width?: number;
  height?: number;
}

export interface ImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: string | Picture | { default: Picture };
  alt: string;
  fill?: boolean;
  priority?: boolean;
  preload?: boolean;
  quality?: number | string;
  placeholder?: string;
  blurDataURL?: string;
  unoptimized?: boolean;
  overrideSrc?: string;
  loader?: (asked: { src: string; width: number; quality?: number }) => string;
}

export function Image({ src, fill, priority, preload, quality: _quality, placeholder: _placeholder, blurDataURL: _blur, unoptimized: _plain, overrideSrc, loader, width, height, loading, style, ...props }: ImageProps): ReactNode {
  const file: Picture = typeof src === 'string' ? { src } : 'default' in src ? src.default : src;
  const size = { width: width ?? file.width, height: height ?? file.height };
  const over = { position: 'absolute', width: '100%', height: '100%', inset: 0 } as const;
  const from = overrideSrc ?? loader?.({ src: file.src, width: Number(size.width ?? 1080) }) ?? file.src;
  return <img {...props} {...(fill ? {} : size)} src={from} loading={priority || preload ? 'eager' : (loading ?? 'lazy')} decoding="async" style={{ color: 'transparent', ...(fill ? over : {}), ...style }} />;
}

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  href: string | { pathname?: string | null; query?: Record<string, string | number>; hash?: string | null };
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean | 'auto' | null;
}

export function Link({ href, replace: _replace, scroll: _scroll, prefetch: _prefetch, ...props }: LinkProps): ReactNode {
  const query = typeof href === 'string' || !href.query ? '' : `?${Object.entries(href.query).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&')}`;
  const to = typeof href === 'string' ? href : `${href.pathname ?? ''}${query}${href.hash ? `#${href.hash.replace(/^#/, '')}` : ''}`;
  return <a {...props} href={to} />;
}

export function dynamic<Props extends object>(load: () => Promise<ComponentType<Props> | { default: ComponentType<Props> }>, { loading: Loading }: { loading?: ComponentType<object>; ssr?: boolean } = {}): ComponentType<Props> {
  const Loaded = lazy(async () => {
    const module = await load();
    return 'default' in module ? module : { default: module };
  });
  return function Dynamic(props: Props) {
    return (
      <Suspense fallback={Loading ? <Loading /> : null}>
        <Loaded {...props} />
      </Suspense>
    );
  };
}
