// Test-only (M6, --extract-ui browser proof): the React ORIGINAL ProductFilters, unchanged, inside the app it reads.
// Next's own router, pathname and search-params contexts are provided with the values the targets get as props, and
// the zustand store holds the same user. router.push shows its argument, as the target wrappers' onRouterPush does.
import './next-env';
import { useMemo, useState } from 'react';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import ProductFilters from './ProductFilters';
import { useAuthStore } from './auth-store';

const SEARCH = new URLSearchParams('category=bags');
useAuthStore.setState({ user: { id: 'u1', name: 'Ada' } });

export function ProductFiltersApp() {
  const [lastPush, setLastPush] = useState('');
  const router = useMemo(
    () => ({ push: (href: string) => setLastPush(href), replace: () => undefined, back: () => undefined, forward: () => undefined, refresh: () => undefined, prefetch: () => undefined, hmrRefresh: () => undefined, bfcacheId: '' }),
    [],
  );
  return (
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value="/products">
        <SearchParamsContext.Provider value={SEARCH}>
          <ProductFilters title="Products" />
          <p className="px-4 font-sans text-xs text-neutral-500">{lastPush || 'No navigation yet'}</p>
          <input readOnly aria-label="Last navigation" className="mx-4 font-sans text-xs" value={lastPush} />
        </SearchParamsContext.Provider>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>
  );
}

export default ProductFiltersApp;
