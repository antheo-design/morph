'use client';

import { motion } from 'framer-motion';
/** Drag with momentum (React's default): released while moving, it glides on and stops inside its constraints. */
export function DragFling() {
  return (
    <div className="relative h-72 w-96 rounded-2xl bg-zinc-100">
      <motion.div drag dragConstraints={{ left: 0, right: 240, top: 0, bottom: 160 }} className="absolute left-6 top-6 flex h-16 w-24 items-center justify-center rounded-xl bg-amber-500 text-sm font-semibold text-white">
        Fling
      </motion.div>
    </div>
  );
}
