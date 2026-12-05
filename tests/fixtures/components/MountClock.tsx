import { useEffect, useRef } from 'react';

/**
 * Stripes that move one pixel per millisecond from the moment the effect runs: the first frame shows when the
 * component's effects ran. A page that runs them a frame late (16 ms) shows the stripes shifted by half a period.
 */
export function MountClock() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const start = performance.now();
    let frame = 0;
    const draw = () => {
      const el = box.current;
      if (el) el.style.backgroundPosition = `${Math.round(performance.now() - start) % 32}px 0`;
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div
      ref={box}
      style={{ width: 192, height: 96, backgroundImage: 'repeating-linear-gradient(90deg, #111 0 16px, #fff 16px 32px)' }}
    />
  );
}
