/** Swiped up this far (px), or this fast (px per ms), a component is on its way to the phone. */
const FAR = 90;
const FAST = 0.7;

export interface Flick {
  /** what goes along with the pointer */
  moves: HTMLElement;
  /** whether there is anywhere to send it */
  able: () => boolean;
  away: () => void;
}

/** Lets a person throw a component off the page by its header. The button beside it does the same. */
export function flick(grip: HTMLElement, { moves, able, away }: Flick): void {
  grip.addEventListener('pointerdown', (down) => {
    if (!able() || down.button !== 0 || (down.target as Element).closest('button, a')) return;
    const path = [{ y: down.clientY, at: down.timeStamp }];
    grip.setPointerCapture(down.pointerId);
    grip.classList.add('held');
    moves.classList.add('follows');
    const move = (e: PointerEvent): void => {
      path.push({ y: e.clientY, at: e.timeStamp });
      // the speed is that of the last moment, not of the whole way
      while (path.length > 2 && e.timeStamp - (path[0]?.at ?? 0) > 100) path.shift();
      moves.style.transform = `translateY(${Math.min(0, e.clientY - down.clientY)}px)`;
    };
    const end = (e: PointerEvent): void => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      grip.classList.remove('held');
      moves.classList.remove('follows');
      moves.style.transform = '';
      const [first] = path;
      const speed = first ? (first.y - e.clientY) / Math.max(1, e.timeStamp - first.at) : 0;
      if (e.type === 'pointerup' && (down.clientY - e.clientY > FAR || speed > FAST)) away();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  });
}
