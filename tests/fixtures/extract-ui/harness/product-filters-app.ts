// Test-only (M6): the sliced ProductFilters with the app's values as inputs; its outputs do what the React app does.
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ProductFilters } from './product-filters';

@Component({
  selector: 'ui-product-filters-app',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ProductFilters],
  host: { style: 'display: contents' },
  template: `<ui-product-filters title="Products" pathname="/products" [searchParams]="searchParams" [user]="user()" (routerPush)="lastPush.set($event)" (logout)="user.set(null)" /><p class="px-4 font-sans text-xs text-neutral-500">{{ lastPush() || 'No navigation yet' }}</p><input readonly aria-label="Last navigation" class="mx-4 font-sans text-xs" [value]="lastPush()" />`,
})
export class ProductFiltersApp {
  protected readonly searchParams = new URLSearchParams('category=bags');
  protected readonly user = signal<{ id: string; name: string } | null>({ id: 'u1', name: 'Ada' });
  protected readonly lastPush = signal('');
}

export default ProductFiltersApp;
