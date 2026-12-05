import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';

export interface ExpandableCardProps {
  title: string;
  summary: string;
  details: string[];
  defaultExpanded?: boolean;
}

export function ExpandableCard({ title, summary, details, defaultExpanded = false }: ExpandableCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <motion.div
      layout
      onClick={() => setExpanded((e) => !e)}
      transition={{ layout: { type: 'spring', stiffness: 260, damping: 30 } }}
      className="w-80 cursor-pointer overflow-hidden rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm"
      style={{ borderRadius: 16 }}
    >
      <motion.div layout="position" className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-900">{title}</h3>
          <p className="mt-1 text-sm text-zinc-500">{summary}</p>
        </div>
        <motion.span animate={{ rotate: expanded ? 180 : 0 }} className="mt-0.5 text-zinc-400">
          <ChevronDown className="h-4 w-4" />
        </motion.span>
      </motion.div>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.ul
            key="details"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { delay: 0.1 } }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            className="mt-4 space-y-2 border-t border-zinc-100 pt-4"
          >
            {details.map((line) => (
              <li key={line} className="flex gap-2 text-sm text-zinc-600">
                <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-zinc-400" />
                {line}
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
