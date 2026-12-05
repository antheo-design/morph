'use client';

import { useEffect, useRef, useState } from 'react';

export interface UnmountForgetsProps {
  size?: number;
}

/**
 * A component with a bug on purpose: its canvas loop and its interval are torn down on unmount, but its window
 * `resize` listener is never removed. The unmount leak check must find exactly that listener in React, and nothing else.
 */
export function UnmountForgets({ size = 96 }: UnmountForgetsProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ticks, setTicks] = useState(0);
  const [viewport, setViewport] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = size;
    canvas.height = size;
    let raf = 0;
    const frame = (now: number) => {
      ctx.fillStyle = '#eef2ff';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#4f46e5';
      ctx.fillRect(size / 4, size / 4, (size / 2) * (0.5 + 0.5 * Math.sin(now / 250)), size / 2);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  useEffect(() => {
    const id = setInterval(() => setTicks((t) => t + 1), 200);
    return () => clearInterval(id);
  }, []);

  // the bug: the listener is added and never removed
  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);
  }, []);

  return (
    <div className="flex items-center gap-3 rounded-lg bg-indigo-50 p-3 font-mono text-xs text-indigo-900">
      <canvas ref={canvasRef} style={{ width: size, height: size, display: 'block' }} />
      <span>
        ticks {ticks} · viewport {viewport}
      </span>
    </div>
  );
}
