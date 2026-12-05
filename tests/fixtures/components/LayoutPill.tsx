'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';

const TABS = ['Home', 'Pricing', 'Documentation'];

/** Three tabs with a shared-element pill (layoutId="pill") that moves and stretches to the picked tab. */
export function LayoutPill() {
  const [active, setActive] = useState('Home');
  return (
    <div role="tablist" className="flex gap-1 rounded-full bg-zinc-100 p-1">
      {TABS.map((tab) => (
        <button
          key={tab}
          role="tab"
          type="button"
          aria-selected={active === tab}
          onClick={() => setActive(tab)}
          className="relative rounded-full px-4 py-1.5 text-sm font-medium text-zinc-700"
        >
          {active === tab && (
            <motion.span
              layoutId="pill"
              className="absolute inset-0 rounded-full bg-zinc-900"
              transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            />
          )}
          <span className={`relative ${active === tab ? 'text-white' : ''}`}>{tab}</span>
        </button>
      ))}
    </div>
  );
}
