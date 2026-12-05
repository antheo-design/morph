import { useState } from 'react';
import { cn, initials } from '@/lib/utils';

export type Person = { name: string; imageUrl?: string };

const palette = ['bg-rose-100 text-rose-700', 'bg-sky-100 text-sky-700', 'bg-amber-100 text-amber-800', 'bg-emerald-100 text-emerald-700', 'bg-violet-100 text-violet-700'];

function colorFor(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return palette[Math.abs(hash) % palette.length];
}

const sizeClasses = { sm: 'h-7 w-7 text-[10px]', md: 'h-9 w-9 text-xs', lg: 'h-11 w-11 text-sm' };

function Avatar({ person, size }: { person: Person; size: keyof typeof sizeClasses }) {
  const [failed, setFailed] = useState(false);
  const showImage = person.imageUrl && !failed;
  return (
    <span
      title={person.name}
      className={cn('relative inline-flex items-center justify-center overflow-hidden rounded-full font-semibold ring-2 ring-white', sizeClasses[size], !showImage && colorFor(person.name))}
    >
      {showImage ? <img src={person.imageUrl} alt={person.name} onError={() => setFailed(true)} className="h-full w-full object-cover" /> : initials(person.name)}
    </span>
  );
}

export interface AvatarGroupProps {
  people: Person[];
  max?: number;
  size?: keyof typeof sizeClasses;
}

export function AvatarGroup({ people, max = 4, size = 'md' }: AvatarGroupProps) {
  const visible = people.slice(0, max);
  const overflow = people.length - visible.length;

  return (
    <div className="flex items-center">
      <div className="flex -space-x-2">
        {visible.map((person) => (
          <Avatar key={person.name} person={person} size={size} />
        ))}
        {overflow > 0 && (
          <span className={cn('inline-flex items-center justify-center rounded-full bg-zinc-100 font-medium text-zinc-600 ring-2 ring-white', sizeClasses[size])}>
            +{overflow}
          </span>
        )}
      </div>
      <span className="ml-3 text-sm text-zinc-600">
        {people.length} {people.length === 1 ? 'member' : 'members'}
      </span>
    </div>
  );
}
