'use client';

import { motion } from 'framer-motion';

export interface HoverTileProps {
  label?: string;
}

/** A tile that grows on hover and shrinks on press: motion like SpringCard's, so both need the same helper file. */
export function HoverTile({ label = 'Tile' }: HoverTileProps) {
  return (
    <motion.button
      type="button"
      className="rounded-xl bg-zinc-900 px-6 py-4 text-white"
      whileHover={{ scale: 1.1 }}
      whileTap={{ scale: 0.9 }}
      transition={{ type: 'spring', stiffness: 300, damping: 20 }}
    >
      {label}
    </motion.button>
  );
}
