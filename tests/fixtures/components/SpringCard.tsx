'use client';

import { motion } from 'framer-motion';

export interface SpringCardProps {
  title?: string;
  body?: string;
}

/** A card that springs in, lifts on hover and sinks on press. */
export function SpringCard({ title = 'Spring card', body = 'Hover me, then press.' }: SpringCardProps) {
  return (
    <motion.div
      className="w-64 rounded-2xl bg-white p-6 shadow-lg ring-1 ring-black/5"
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ scale: 1.08, y: -6 }}
      whileTap={{ scale: 0.94 }}
      transition={{ type: 'spring', stiffness: 260, damping: 18 }}
    >
      <h3 className="text-lg font-bold text-zinc-900">{title}</h3>
      <p className="mt-2 text-sm text-zinc-500">{body}</p>
    </motion.div>
  );
}
