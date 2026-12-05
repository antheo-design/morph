'use client';

import { useEffect, useRef, useState } from 'react';

export interface CanvasWavesProps {
  size?: number;
  color?: string;
  speed?: number;
}

/** An animated canvas: three sine waves drawn every frame, faster while hovered. */
export function CanvasWaves({ size = 200, color = '#7c3aed', speed = 1 }: CanvasWavesProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverRef = useRef(false);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = size;
    canvas.height = size;
    let raf = 0;
    let t = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      t += dt * speed * (hoverRef.current ? 3 : 1);
      ctx.clearRect(0, 0, size, size);
      ctx.fillStyle = '#faf5ff';
      ctx.fillRect(0, 0, size, size);
      for (let w = 0; w < 3; w++) {
        ctx.beginPath();
        ctx.lineWidth = 4 - w;
        ctx.strokeStyle = color;
        ctx.globalAlpha = 1 - w * 0.3;
        for (let x = 0; x <= size; x += 4) {
          const y = size / 2 + Math.sin(x / 18 + t * 2 + w) * (size / 6) * (1 - w * 0.25);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [size, color, speed]);

  return (
    <div
      className={`rounded-xl p-2 transition-colors duration-300 ${hovered ? 'bg-violet-300' : 'bg-violet-100'}`}
      onMouseEnter={() => {
        hoverRef.current = true;
        setHovered(true);
      }}
      onMouseLeave={() => {
        hoverRef.current = false;
        setHovered(false);
      }}
    >
      <canvas ref={canvasRef} style={{ width: size, height: size, display: 'block' }} />
    </div>
  );
}
