import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';

/** `next/dynamic` as React.lazy with its fallback. */
export default function dynamic<Props extends object>(load: () => Promise<ComponentType<Props> | { default: ComponentType<Props> }>, options?: { loading?: () => ReactNode; ssr?: boolean }): ComponentType<Props> {
  const Lazy = lazy(async () => {
    const found = await load();
    return typeof found === 'object' && 'default' in found ? found : { default: found };
  });
  const Loading = options?.loading;
  return function Dynamic(props: Props): ReactNode {
    return (
      <Suspense fallback={Loading ? <Loading /> : null}>
        <Lazy {...(props as Props & { ref?: never })} />
      </Suspense>
    );
  };
}
