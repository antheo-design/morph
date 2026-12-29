import { Component, computed, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { type Row, total } from './rows';

@Component({
  selector: 'ui-table',
  host: { style: 'display: contents' },
  template: `
    <table>
      @for (row of sorted(); track row.id; let i = $index, last = $last) {
        <tr [class.last]="last" (click)="picked.emit(row.id)">
          <td>{{ i + 1 }}</td>
          @switch (row.kind) {
            @case ('note') { <td>{{ row.text }}</td> }
            @case ('sum') { <td><b>{{ row.value.toFixed(2) }}</b></td> }
            @default { <td>?</td> }
          }
          <td>@for (tag of row.tags; track $index) { <span [title]="tag">{{ tag }}</span> }</td>
        </tr>
      } @empty {
        <tr><td>{{ empty() }}</td></tr>
      }
    </table>
    <p>{{ total(rows()) }} of {{ limit() }}</p>
    <button (click)="upwards.set(!upwards())">Turn</button>
    <button (click)="more()">More</button>
  `,
})
export class RowTable {
  readonly rows = input.required<Row[]>();
  readonly empty = input('Nothing here');
  readonly start = input(10);
  readonly picked = output<string>();
  protected readonly total = total;
  protected readonly upwards = signal(true);
  protected readonly limit = linkedSignal(() => untracked(() => this.start()));
  protected readonly sorted = computed(() => {
    const rows = this.rows().slice(0, this.limit());
    return this.upwards() ? rows : rows.reverse();
  });
  protected readonly more = () => {
    this.limit.update((n) => n + 10);
  };
}
