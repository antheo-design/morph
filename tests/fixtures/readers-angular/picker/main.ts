import { Component, computed, input, output, signal } from '@angular/core';
import { useAway } from './use-away';
import { type ElementRef, viewChild } from '@angular/core';

@Component({
  selector: 'span[uiChip]',
  host: { class: 'chip', '[class.on]': 'on()', '[attr.title]': 'name()', '(click)': 'pick.emit(name())' },
  template: '{{ name() }}',
})
export class Chip {
  readonly name = input.required<string>();
  readonly on = input(false);
  readonly pick = output<string>();
}

@Component({
  selector: 'ui-picker',
  imports: [Chip],
  host: { style: 'display: contents' },
  templateUrl: './picker.html',
  styles: ['.list { gap: 4px; }'],
})
export class Picker {
  readonly names = input.required<string[]>();
  readonly value = input<string>();
  readonly changed = output<string>();
  protected readonly own = signal<string | null>(null);
  protected readonly text = signal('');
  protected readonly current = computed(() => this.value() ?? this.own());
  private readonly box = viewChild<ElementRef<HTMLDivElement>>('box');
  protected readonly menu = useAway(() => this.box()?.nativeElement ?? null, { delay: 20 });

  protected choose(name: string) {
    this.own.set(name);
    this.changed.emit(name);
    this.menu.close();
  }

  protected typed(event: Event) {
    this.text.set((event.target as HTMLInputElement).value);
  }
}
