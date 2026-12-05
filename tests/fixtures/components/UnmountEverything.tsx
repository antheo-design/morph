'use client';

import { useEffect, useRef, useState } from 'react';

export interface UnmountEverythingProps {
  size?: number;
  color?: string;
}

/**
 * Starts one of everything a component can leave running (a canvas on a requestAnimationFrame loop, an interval, a
 * timeout that re-arms itself, window and document listeners, three observers and a media query listener) and tears
 * every one of them down on unmount. The unmount leak check expects nothing of it to survive in any framework.
 */
export function UnmountEverything({ size = 120, color = '#0f766e' }: UnmountEverythingProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ticks, setTicks] = useState(0);
  const [pulses, setPulses] = useState(0);
  const [viewport, setViewport] = useState(0);
  const [pointerX, setPointerX] = useState(0);
  const [keys, setKeys] = useState(0);
  const [boxWidth, setBoxWidth] = useState(0);
  const [onScreen, setOnScreen] = useState(false);
  const [changes, setChanges] = useState(0);
  const [dark, setDark] = useState(false);

  // a canvas drawn on a requestAnimationFrame loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = size;
    canvas.height = size;
    let raf = 0;
    const frame = (now: number) => {
      ctx.fillStyle = '#f0fdfa';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 4 + Math.sin(now / 300) * (size / 8), 0, Math.PI * 2);
      ctx.fill();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [size, color]);

  // an interval
  useEffect(() => {
    const id = setInterval(() => setTicks((t) => t + 1), 250);
    return () => clearInterval(id);
  }, []);

  // a timeout that re-arms itself
  useEffect(() => {
    let timer = 0;
    const arm = () => {
      timer = window.setTimeout(() => {
        setPulses((p) => p + 1);
        arm();
      }, 400);
    };
    arm();
    return () => window.clearTimeout(timer);
  }, []);

  // window and document listeners
  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth);
    const onPointerMove = (e: PointerEvent) => setPointerX(Math.round(e.clientX));
    const onKeyDown = () => setKeys((k) => k + 1);
    onResize();
    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onPointerMove);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // a ResizeObserver, an IntersectionObserver and a MutationObserver on the box
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const resize = new ResizeObserver((entries) => setBoxWidth(Math.round(entries[0]?.contentRect.width ?? 0)));
    const intersection = new IntersectionObserver((entries) => setOnScreen(entries[0]?.isIntersecting ?? false));
    const mutation = new MutationObserver((records) => setChanges((c) => c + records.length));
    resize.observe(box);
    intersection.observe(box);
    mutation.observe(box, { attributes: true });
    return () => {
      resize.disconnect();
      intersection.disconnect();
      mutation.disconnect();
    };
  }, []);

  // a media query listener
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setDark(e.matches);
    setDark(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  return (
    <div ref={boxRef} className="flex items-center gap-4 rounded-xl bg-teal-50 p-4 font-mono text-xs text-teal-900">
      <canvas ref={canvasRef} style={{ width: size, height: size, display: 'block' }} />
      <ul className="space-y-1">
        <li>ticks {ticks}</li>
        <li>pulses {pulses}</li>
        <li>viewport {viewport}</li>
        <li>pointer {pointerX}</li>
        <li>keys {keys}</li>
        <li>box {boxWidth}</li>
        <li>{onScreen ? 'on screen' : 'off screen'}</li>
        <li>changes {changes}</li>
        <li>{dark ? 'dark' : 'light'}</li>
      </ul>
    </div>
  );
}
