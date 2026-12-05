'use client';

import { motion } from 'framer-motion';

/**
 * Drag: a card held inside constraints (with the default elastic pull past them and no momentum), a card that springs
 * back to where it started (dragSnapToOrigin) and grows while held (whileDrag), and a handle that moves on x only.
 */
export function DragCards() {
  return (
    <div className="relative h-72 w-96 rounded-2xl bg-zinc-100">
      <motion.div
        drag
        dragConstraints={{ left: -20, right: 120, top: -20, bottom: 60 }}
        dragMomentum={false}
        className="absolute left-6 top-6 flex h-16 w-24 items-center justify-center rounded-xl bg-sky-500 text-sm font-semibold text-white"
      >
        Held
      </motion.div>
      <motion.div
        drag
        dragSnapToOrigin
        whileDrag={{ scale: 1.1 }}
        className="absolute left-6 top-32 flex h-16 w-24 items-center justify-center rounded-xl bg-rose-500 text-sm font-semibold text-white"
      >
        Spring
      </motion.div>
      <motion.div
        drag="x"
        dragConstraints={{ left: 0, right: 200 }}
        dragElastic={0.2}
        dragMomentum={false}
        className="absolute bottom-6 left-6 flex h-10 w-16 items-center justify-center rounded-lg bg-zinc-900 text-xs font-semibold text-white"
      >
        Slide
      </motion.div>
    </div>
  );
}
