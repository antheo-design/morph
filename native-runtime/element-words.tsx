import { cloneElement, isValidElement, useCallback, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import { attach } from './element-ref';

/** What an element with words in it takes, whichever component draws it. */
interface Holder {
  ref?: Ref<object>;
  children?: ReactNode;
}

interface Words {
  text: string;
  /** what React had there when it was written */
  over: ReactNode;
}

interface Writer {
  write: (text: string, isExact: boolean) => void;
  /** what was written last and not drawn over */
  read: () => string | null;
}

const writers = new WeakMap<object, Writer>();

/** `element.textContent = text`, for an element in a WrittenWords. `isExact`: line breaks show, as those of `innerText` do. */
export function writeWords(element: object | null | undefined, text: string | number | null | undefined, isExact = false): void {
  if (element) writers.get(element)?.write(text === null || text === undefined ? '' : String(text), isExact);
}

/** `element.textContent`, also right after it was written. */
export function readWords(element: { readonly textContent: string | null } | null | undefined): string {
  if (!element) return '';
  return writers.get(element)?.read() ?? element.textContent ?? '';
}

export interface WrittenWordsProps {
  /** one element that holds only words, by itself or in the one Text inside it */
  children: ReactElement<Holder>;
  /** white space shows as it is (`white-space: pre`) */
  pre?: boolean;
}

/**
 * An element whose words code writes, ten times a second for a clock. Only the element is drawn again, not the component
 * it stands in. As in a browser, what is written stays until React has other words for the element itself.
 */
export function WrittenWords({ children: element, pre = false }: WrittenWordsProps): ReactNode {
  const { ref } = element.props;
  const own = ownWords(element);
  const [written, setWritten] = useState<Words | null>(null);
  const latest = useRef<{ own: ReactNode; written: Words | null }>({ own, written: null });
  // of several texts beside each other React goes on writing to those that are gone from the page
  const isOver = written !== null && !Array.isArray(own) && own !== written.over;
  if (isOver) setWritten(null);
  useLayoutEffect(() => {
    latest.current.own = own;
    if (isOver) latest.current.written = null;
  });
  const hold = useCallback(
    (node: object) => {
      writers.set(node, {
        write(text, isExact) {
          const words = { text: pre || isExact ? text : text.replace(/[ \t\n\r]+/g, ' '), over: latest.current.own };
          latest.current.written = words;
          setWritten((before) => (before?.text === words.text && before.over === words.over ? before : words));
        },
        read: () => latest.current.written?.text ?? null,
      });
      const detach = attach(ref, node);
      return () => {
        writers.delete(node);
        detach();
      };
    },
    [ref, pre],
  );
  return cloneElement(element, { ref: hold }, inside(element, written && !isOver ? written.text : own));
}

/** What a library's part gives the element inside it goes past this, to the element (lib-part.tsx). */
WrittenWords.isAround = true;

const ownWords = ({ props: { children } }: ReactElement<Holder>): ReactNode => (isValidElement<Holder>(children) ? ownWords(children) : children);

/** The words as a child of an element: in the Text it has for them, which is not there while there are none. */
function inside({ props: { children } }: ReactElement<Holder>, words: ReactNode): ReactNode {
  if (!isValidElement<Holder>(children)) return words;
  return words === '' || words === null || words === undefined ? null : cloneElement(children, undefined, inside(children, words));
}
