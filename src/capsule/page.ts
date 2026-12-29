import type { CapsuleElement, CapsuleLeft } from './types.js';

/**
 * What the page holds and no code does: what is typed and ticked, what is open, scrolled, playing and focused. Read from
 * and written to the elements under the roots of a component: its own container first, then what it shows elsewhere on the
 * page (dialogs and menus in a portal), in the order they were put there.
 *
 * Uses the page only through the elements it is given, so it works on a page in another window or frame too.
 */

/** Every element under the roots, in the order of the page, with how many of its tag came before it. */
function* elementsOf(roots: readonly Element[]): Generator<{ element: Element; tag: string; nth: number }> {
  const counts = new Map<string, number>();
  for (const root of roots) {
    for (const element of root.querySelectorAll('*')) {
      const tag = element.localName;
      const nth = counts.get(tag) ?? 0;
      counts.set(tag, nth + 1);
      yield { element, tag, nth };
    }
  }
}

/** The kinds of input whose value is text or a choice a person made, and may be put back. */
const NO_TEXT = new Set(['checkbox', 'radio', 'submit', 'button', 'reset', 'image', 'hidden', 'file', 'password']);

export function packPage(roots: readonly Element[]): { elements: CapsuleElement[]; left: CapsuleLeft[] } {
  const elements: CapsuleElement[] = [];
  const left: CapsuleLeft[] = [];
  for (const { element, tag, nth } of elementsOf(roots)) {
    const held: Partial<CapsuleElement> = {};
    const stays = (why: string): void => void left.push({ place: null, name: `${tag} ${nth + 1}`, at: '', why });
    if (tag === 'input') {
      const input = element as HTMLInputElement;
      if (input.type === 'checkbox' || input.type === 'radio') {
        held.checked = input.checked;
        if (input.indeterminate) held.mixed = true;
      } else if (input.type === 'file') {
        if (input.files?.length) stays('a page may not choose a file for the person');
      } else if (input.type === 'password') {
        if (input.value) stays('a typed password stays where it was typed');
      } else if (!NO_TEXT.has(input.type)) {
        held.text = input.value;
      }
    } else if (tag === 'textarea') {
      held.text = (element as HTMLTextAreaElement).value;
    } else if (tag === 'select') {
      held.chosen = [...(element as HTMLSelectElement).options].flatMap((option, i) => (option.selected ? [i] : []));
    } else if (tag === 'details') {
      if ((element as HTMLDetailsElement).open) held.open = true;
    } else if (tag === 'dialog') {
      if ((element as HTMLDialogElement).open) {
        held.open = true;
        if (matches(element, ':modal')) held.modal = true;
      }
    } else if (tag === 'video' || tag === 'audio') {
      const media = element as HTMLMediaElement;
      if (media.currentTime > 0 || !media.paused) {
        held.media = { time: media.currentTime, playing: !media.paused && !media.ended, volume: media.volume, muted: media.muted, rate: media.playbackRate };
      }
    } else if (tag === 'canvas') {
      stays('what is drawn on it is drawn again by its code');
    } else if (tag === 'iframe') {
      stays('the page inside it starts again');
    }
    if (element.getAttribute('contenteditable') !== null && element.getAttribute('contenteditable') !== 'false') stays('text typed into an element that is not a field stays');
    if (element.scrollLeft || element.scrollTop) held.scroll = [element.scrollLeft, element.scrollTop];
    if (isFocused(element)) held.focused = true;
    const selection = held.text === undefined ? null : selectionOf(element as HTMLInputElement);
    // where the cursor is in a field nobody is in says nothing
    if (selection && held.focused) held.selection = selection;
    if (Object.keys(held).length > 0) elements.push({ tag, nth, ...held });
  }
  return { elements, left };
}

export interface OpenPageOptions {
  /**
   * Fields whose value the code holds. Their text came with the state, and if that state stayed behind, a field must not
   * show something else than the code believes.
   */
  controlled?: (element: Element) => boolean;
  /**
   * The person is in the other version and this one goes beside it: the focus stays where it is, and what is not open
   * there closes here.
   */
  beside?: boolean;
}

/** Puts it back. What finds no element, or may not be set, is in the answer. */
export function openPage(roots: readonly Element[], elements: readonly CapsuleElement[], options: OpenPageOptions = {}): CapsuleLeft[] {
  const left: CapsuleLeft[] = [];
  const wanted = new Map(elements.map((held) => [`${held.tag} ${held.nth}`, held]));
  const found: { element: Element; held: CapsuleElement }[] = [];
  for (const { element, tag, nth } of elementsOf(roots)) {
    const held = wanted.get(`${tag} ${nth}`);
    if (held) found.push({ element, held });
    if (options.beside && !held?.open) shut(element);
    wanted.delete(`${tag} ${nth}`);
  }
  for (const held of wanted.values()) left.push({ place: null, name: `${held.tag} ${held.nth + 1}`, at: '', why: 'there is no such element here' });

  for (const { element, held } of found) {
    if (options.controlled?.(element)) continue;
    const field = element as HTMLInputElement;
    if (held.text !== undefined && !NO_TEXT.has(field.type) && field.value !== held.text) field.value = held.text;
    if (held.checked !== undefined && field.checked !== held.checked) field.checked = held.checked;
    if (held.mixed) field.indeterminate = true;
    if (held.chosen) {
      const chosen = new Set(held.chosen);
      [...(element as HTMLSelectElement).options].forEach((option, i) => {
        if (option.selected !== chosen.has(i)) option.selected = chosen.has(i);
      });
    }
  }
  for (const { element, held } of found) {
    if (held.tag === 'details' && held.open) (element as HTMLDetailsElement).open = true;
    if (held.tag === 'dialog' && held.open && !(element as HTMLDialogElement).open) {
      if (held.modal) (element as HTMLDialogElement).showModal();
      else (element as HTMLDialogElement).show();
    }
    if (held.media) openMedia(element as HTMLMediaElement, held.media);
  }
  // scrolling needs everything above it to be open and filled; focus is last, because opening a dialog moves it
  for (const { element, held } of found) {
    if (held.scroll) [element.scrollLeft, element.scrollTop] = held.scroll;
  }
  for (const { element, held } of found) {
    if (!held.focused || options.beside) continue;
    (element as HTMLElement).focus({ preventScroll: true });
    if (held.selection) select(element as HTMLInputElement, held.selection);
  }
  return left;
}

function shut(element: Element): void {
  if (element.localName === 'details' && (element as HTMLDetailsElement).open) (element as HTMLDetailsElement).open = false;
  if (element.localName === 'dialog' && (element as HTMLDialogElement).open) (element as HTMLDialogElement).close();
}

function openMedia(media: HTMLMediaElement, held: NonNullable<CapsuleElement['media']>): void {
  media.volume = held.volume;
  media.muted = held.muted;
  media.playbackRate = held.rate;
  const go = (): void => {
    media.currentTime = held.time;
    // a page may refuse to play with sound before the person has touched it; then it stands ready at the right moment
    if (held.playing) void Promise.resolve(media.play()).catch(() => {});
  };
  if (media.readyState >= 1) go();
  else media.addEventListener('loadedmetadata', go, { once: true });
}

/** The cursor or the marked text of a field; null for fields that do not say (a number, a colour). */
function selectionOf(field: HTMLInputElement): CapsuleElement['selection'] | null {
  try {
    const { selectionStart, selectionEnd, selectionDirection } = field;
    return typeof selectionStart === 'number' && typeof selectionEnd === 'number' ? [selectionStart, selectionEnd, selectionDirection ?? 'none'] : null;
  } catch {
    return null;
  }
}

function select(field: HTMLInputElement, [start, end, direction]: NonNullable<CapsuleElement['selection']>): void {
  try {
    field.setSelectionRange(start, end, direction);
  } catch {
    // a field of another type here: it has the focus, and no cursor to place
  }
}

function isFocused(element: Element): boolean {
  const root = element.getRootNode() as Document | ShadowRoot;
  return root.activeElement === element;
}

function matches(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false; // a selector this page does not know
  }
}
