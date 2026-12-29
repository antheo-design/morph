export class Counter {
  count = $state(0);
  step: number;
  #clicks = $state(0);
  double = $derived(this.count * 2);

  constructor(count: number, step = 1) {
    this.count = count;
    this.step = step;
  }

  get clicks() {
    return this.#clicks;
  }

  get summary() {
    const count = this.count;
    return `${count} after ${this.clicks} clicks`;
  }

  add = () => {
    this.count += this.step;
    this.#clicks++;
  };

  jump(count: number) {
    this.count = count;
  }

  reset() {
    this.jump(0);
    this.#clicks = 0;
  }
}

export class Tasks {
  items = $state<{ id: number; text: string; done: boolean }[]>([]);
  filter = $state<'all' | 'open'>('all');
  private next = 1;
  shown = $derived.by(() => (this.filter === 'all' ? this.items : this.items.filter((task) => !task.done)));
  left = $derived(this.items.filter((task) => !task.done).length);

  constructor(texts: string[] = []) {
    for (const text of texts) this.add(text);
  }

  add(text: string) {
    this.items.push({ id: this.next++, text, done: false });
  }

  toggle(id: number) {
    const task = this.items.find((one) => one.id === id);
    if (task) task.done = !task.done;
  }

  remove(id: number) {
    this.items = this.items.filter((task) => task.id !== id);
  }
}
