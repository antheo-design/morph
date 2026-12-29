import { DestroyRef, ElementRef, inject, InjectionToken, untracked, type FactoryProvider, type WritableSignal } from '@angular/core';
import { enter, hookScope, leave, scopeOf, stand, type Instance, type Scope } from './store.js';

/** What instrumented Angular code imports (instrument/angular.ts writes the calls). */

interface Place {
  instance: Instance | null;
}
const AROUND = new InjectionToken<Place>('capsule');

/** Stands among the providers of a component: the components inside it find it there. */
export const around = (): FactoryProvider => ({ provide: AROUND, useFactory: (): Place => ({ instance: null }) });

/** `cells`: says how to read and set what is kept in plain fields, which stand below this one in the class. */
export function component(name: string, cells: (scope: AngularScope) => void = () => {}): AngularScope {
  const instance = enter(name, inject(AROUND, { optional: true, skipSelf: true })?.instance ?? null);
  const place = inject(AROUND, { optional: true, self: true });
  if (place) place.instance = instance;
  const element = inject<ElementRef<Node>>(ElementRef).nativeElement;
  instance.node = () => element;
  stand(instance);
  inject(DestroyRef).onDestroy(() => leave(instance));
  const scope = withLater(scopeOf(instance));
  cells(scope);
  return scope;
}

export interface AngularScope extends Scope {
  /**
   * The computation of a linked signal, which runs when the signal is first read. That can be long after the capsule was
   * opened, so the packed value is taken now. The computation still runs, for the signals it follows.
   */
  later: <A extends unknown[], T>(cell: string, compute: (...args: A) => T) => (...args: A) => T;
}

const NOTHING = Symbol('nothing');

const withLater = (scope: Scope): AngularScope => ({
  ...scope,
  later: <A extends unknown[], T>(cell: string, compute: (...args: A) => T) => {
    const given = scope.first(cell, () => NOTHING);
    let waiting = given !== NOTHING;
    return (...args: A): T => {
      const own = compute(...args);
      if (!waiting) return own;
      waiting = false;
      return given as T;
    };
  },
});

/** A function of the conversion that holds state of its own, called while a component is made. */
export const hook = (name: string): AngularScope => withLater(hookScope(name));

/** A signal, with the capsule told how to read and set it. */
export function held<T>(scope: Scope, cell: string, signal: WritableSignal<T>): WritableSignal<T> {
  scope.cell(cell, () => untracked(signal), (value) => signal.set(value as T));
  return signal;
}
