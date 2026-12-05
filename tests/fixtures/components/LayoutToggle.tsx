'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';

/**
 * `layout` on elements whose box a click changes: a switch knob that slides from one end to the other (position), and
 * a card that grows to show its details (size, with layout="position" on its title so the text is not stretched).
 */
export function LayoutToggle() {
  const [on, setOn] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <div className="flex w-72 flex-col items-start gap-4">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Wi-Fi"
        onClick={() => setOn(!on)}
        className={`flex h-8 w-16 rounded-full p-1 ${on ? 'justify-end bg-emerald-500' : 'justify-start bg-zinc-300'}`}
      >
        <motion.span layout className="block h-6 w-6 rounded-full bg-white shadow" transition={{ type: 'spring', stiffness: 700, damping: 30 }} />
      </button>
      <motion.div layout onClick={() => setOpen(!open)} className="w-full cursor-pointer rounded-xl bg-zinc-900 p-4 text-white" style={{ borderRadius: 12 }}>
        <motion.h3 layout="position" className="text-sm font-semibold">
          Order summary
        </motion.h3>
        {open && (
          <p className="mt-2 text-xs text-zinc-300">
            Two items, shipped together. Arrives Thursday.
          </p>
        )}
      </motion.div>
    </div>
  );
}
