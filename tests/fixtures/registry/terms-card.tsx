'use client';

import * as React from 'react';
import { motion } from 'motion/react';
import { cn } from 'cn';

import { Checkbox } from '@/registry/new-york-v4/ui/checkbox';

export function TermsCard({ className }: { className?: string }) {
  const [accepted, setAccepted] = React.useState<boolean | 'indeterminate'>(false);
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={cn('flex items-center gap-3 rounded-xl border p-4', className)}>
      <Checkbox id="terms" checked={accepted} onCheckedChange={setAccepted} aria-label="Accept terms" />
      <span className="text-sm">{accepted === true ? 'Terms accepted' : 'Accept terms and conditions'}</span>
    </motion.div>
  );
}
