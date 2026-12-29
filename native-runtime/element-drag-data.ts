import type { HostInstance } from 'react-native';
import type { EventHandler, SyntheticEvent } from './element-events';

/** A file as a form's field gives it too, with an address on the phone. */
type Sent = File & { readonly uri: string };

type Effect = 'none' | 'copy' | 'link' | 'move';

const TEXT = 'text/plain';
/** The old names a browser still takes: `getData('Text')`. */
const kindOf = (type: string): string => ({ text: TEXT, url: 'text/uri-list' })[type.toLowerCase()] ?? type.toLowerCase();

/** What is dragged, as `event.dataTransfer` holds it. As in a browser, only its kinds are known while it is on its way. */
export class DragData {
  dropEffect: Effect = 'none';
  effectAllowed: Effect | 'copyLink' | 'copyMove' | 'linkMove' | 'all' | 'uninitialized' = 'uninitialized';
  /** no other app gives a file to this one by a drag */
  readonly files: readonly Sent[] & { item(index: number): Sent | null } = Object.assign([], { item: () => null });
  /** where the drag is: it is filled where it starts, and read where it ends */
  phase: 'start' | 'way' | 'drop' = 'start';
  private readonly held = new Map<string, string>();

  get types(): readonly string[] {
    return [...this.held.keys()];
  }
  get items(): readonly { readonly kind: 'string' | 'file'; readonly type: string; getAsString(take: (text: string) => void): void; getAsFile(): File | null }[] {
    return this.types.map((type) => ({ kind: 'string' as const, type, getAsString: (take: (text: string) => void) => take(this.getData(type)), getAsFile: () => null }));
  }
  setData(type: string, data: string): void {
    if (this.phase === 'start') this.held.set(kindOf(type), String(data));
  }
  getData(type: string): string {
    return this.phase === 'way' ? '' : (this.held.get(kindOf(type)) ?? '');
  }
  clearData(type?: string): void {
    if (this.phase !== 'start') return;
    if (type === undefined) this.held.clear();
    else this.held.delete(kindOf(type));
  }
  /** the element itself goes with the finger */
  setDragImage(_image: unknown, _x: number, _y: number): void {}
}

export interface DragEvent<Target = HostInstance> extends SyntheticEvent<Target> {
  readonly dataTransfer: DragData;
  /** for `dragenter` the element the finger comes from, for `dragleave` the one it goes to */
  readonly relatedTarget: HostInstance | null;
  readonly clientX: number;
  readonly clientY: number;
  readonly pageX: number;
  readonly pageY: number;
  readonly screenX: number;
  readonly screenY: number;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

type Handler = EventHandler<DragEvent> | null;

/** The attributes of an element that is dragged, or that something is dropped on. */
export interface DragAttributes {
  draggable?: boolean | 'true' | 'false';
  onDragStart?: Handler;
  onDrag?: Handler;
  onDragEnd?: Handler;
  onDragEnter?: Handler;
  onDragOver?: Handler;
  onDragLeave?: Handler;
  onDrop?: Handler;
}
