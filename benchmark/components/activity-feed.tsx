import { motion, type Variants } from 'framer-motion';
import { GitBranch, MessageSquare, UserPlus, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export type Activity = { id: string; kind: 'comment' | 'deploy' | 'invite'; actor: string; text: string; time: string };

const kindIcon: Record<Activity['kind'], LucideIcon> = { comment: MessageSquare, deploy: GitBranch, invite: UserPlus };
const kindColor: Record<Activity['kind'], string> = {
  comment: 'bg-sky-100 text-sky-600',
  deploy: 'bg-emerald-100 text-emerald-600',
  invite: 'bg-violet-100 text-violet-600',
};

const list: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06, delayChildren: 0.05 } },
};

const row: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 300, damping: 24 } },
};

export interface ActivityFeedProps {
  title?: string;
  items: Activity[];
}

export function ActivityFeed({ title = 'Recent activity', items }: ActivityFeedProps) {
  return (
    <section className="w-96 rounded-xl border border-zinc-200 bg-white p-4">
      <h2 className="mb-3 text-sm font-semibold text-zinc-900">{title}</h2>
      <motion.ul variants={list} initial="hidden" animate="show" className="space-y-3">
        {items.map((item) => {
          const Icon = kindIcon[item.kind];
          return (
            <motion.li key={item.id} variants={row} className="flex items-start gap-3">
              <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full', kindColor[item.kind])}>
                <Icon className="h-3.5 w-3.5" />
              </span>
              <p className="flex-1 text-sm text-zinc-600">
                <span className="font-medium text-zinc-900">{item.actor}</span> {item.text}
              </p>
              <time className="shrink-0 text-xs text-zinc-400">{item.time}</time>
            </motion.li>
          );
        })}
      </motion.ul>
    </section>
  );
}
