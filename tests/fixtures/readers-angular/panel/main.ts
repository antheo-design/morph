import { afterNextRender, afterRenderEffect, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { cn } from './cn';

export type Tone = 'calm' | 'loud';
const tones: Record<Tone, string> = { calm: 'bg-white', loud: 'bg-red-500' };
let nextId = 0;

@Component({
  selector: 'ui-badge',
  host: { style: 'display: contents' },
  template: `<b [class]="cn('badge', tone())"><ng-content /></b>`,
})
export class Badge {
  readonly tone = input<string>('');
  protected readonly cn = cn;
}

@Component({
  selector: 'ui-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Badge],
  host: { style: 'display: contents' },
  template: `@let shown = open() && !busy();
<section [id]="id" [class]="cn(tones[tone()], shown && 'open')" [class.busy]="busy()" [style.width.px]="width()" [style]="{ color: tone() === 'loud' ? 'red' : 'black' }" #root>
  <h2 title="Panel {{ title() }}">{{ title() }}, {{ count() }} times</h2>
  <button type="button" [disabled]="busy()" [attr.aria-expanded]="open()" (click)="toggle($event)">
    @if (open()) { Close } @else { Open }
  </button>
  @if (shown) {
    <p>Body <ui-badge [tone]="tone()">{{ count() }}</ui-badge>&ngsp;<i>end</i></p>
    <ng-content />
  }
</section>`,
})
export class Panel {
  readonly title = input.required<string>();
  readonly tone = input<Tone>('calm');
  readonly width = input<number>();
  readonly open = model(false);
  readonly closed = output<number>();
  protected readonly id = `panel-${nextId++}`;
  protected readonly busy = signal(false);
  protected readonly count = signal(0);
  protected readonly label = computed(() => `${this.title()} ${this.count()}`);
  private readonly root = viewChild<ElementRef<HTMLElement>>('root');
  private readonly destroyRef = inject(DestroyRef);
  private last = 0;
  protected readonly cn = cn;
  protected readonly tones = tones;

  constructor() {
    effect(() => {
      document.title = this.label();
    });
    afterRenderEffect((onCleanup) => {
      const open = this.open();
      untracked(() => {
        if (!open) return;
        const stop = () => this.busy.set(false);
        window.addEventListener('blur', stop);
        this.root()?.nativeElement.focus();
        onCleanup(() => window.removeEventListener('blur', stop));
      });
    });
    afterNextRender(() => {
      const timer = setInterval(() => this.count.update((n) => n + 1), 730);
      this.destroyRef.onDestroy(() => clearInterval(timer));
    });
  }

  protected toggle(event: Event) {
    event.stopPropagation();
    this.last = this.count();
    if (this.open()) this.closed.emit(this.last);
    this.open.set(!this.open());
  }
}
