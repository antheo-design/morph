import { useState } from 'react';
import { cn } from '@/lib/cn';

interface Person {
  name: string;
  src?: string;
}

const PEOPLE: Person[] = [
  { name: 'Ada Osei', src: 'https://example.com/ada.jpg' },
  { name: 'Ben Ruiz' },
  { name: 'Chloe Park', src: 'https://example.com/chloe.jpg' },
  { name: 'Dev Anand' },
  { name: 'Eli Moss' },
];

function Avatar({ person, className }: { person: Person; className?: string }) {
  const [broken, setBroken] = useState(false);
  const initials = person.name
    .split(' ')
    .map((word) => word[0])
    .join('');
  return (
    <span title={person.name} className={cn('inline-flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-teal-100 text-sm font-medium text-teal-800 ring-2 ring-white', className)}>
      {person.src && !broken ? <img src={person.src} alt={person.name} onError={() => setBroken(true)} className="h-full w-full object-cover" /> : initials}
    </span>
  );
}

export function AvatarStack({ people = PEOPLE, max = 3 }: { people?: Person[]; max?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? people : people.slice(0, max);
  const hidden = people.length - shown.length;
  return (
    <div className="flex items-center">
      <div className="flex -space-x-3">
        {shown.map((person) => (
          <Avatar key={person.name} person={person} />
        ))}
        {hidden > 0 && <span className="z-10 inline-flex h-10 w-10 items-center justify-center rounded-full bg-zinc-800 text-xs font-medium text-white ring-2 ring-white">+{hidden}</span>}
      </div>
      <button type="button" className="ml-3 text-sm text-zinc-500 underline" onClick={() => setAll((a) => !a)}>
        {all ? 'Show fewer' : 'Show all'}
      </button>
    </div>
  );
}
