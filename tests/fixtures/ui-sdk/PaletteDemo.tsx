'use client';

/*
 * The UI SDK pilot's command palette (commit 1d7a1fc9, ./CommandPalette.tsx copied as it is from
 * src/components/essentials/command-palette), opened from a button, with a few commands (two with pages of their
 * own) and the last one run shown under the button.
 */

import { useState } from 'react';
import { CommandPalette, type CommandItem } from './CommandPalette';

export function PaletteDemo() {
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState('Nothing run yet');
  const items: CommandItem[] = [
    { id: 'inbox', label: 'Inbox', hint: '3 unread', group: 'Go to', onRun: () => setSaid('Went to Inbox') },
    { id: 'projects', label: 'Projects', group: 'Go to', onRun: () => setSaid('Went to Projects') },
    { id: 'calendar', label: 'Calendar', group: 'Go to', keywords: ['schedule'], onRun: () => setSaid('Went to Calendar') },
    { id: 'issue', label: 'Create issue', hint: 'C', group: 'Actions', onRun: () => setSaid('Created an issue') },
    {
      id: 'theme',
      label: 'Change theme',
      group: 'Actions',
      placeholder: 'Choose a theme',
      items: [
        { id: 'light', label: 'Light', onRun: () => setSaid('Theme: light') },
        { id: 'dark', label: 'Dark', onRun: () => setSaid('Theme: dark') },
      ],
    },
  ];
  return (
    <div style={{ display: 'grid', gap: 10, justifyItems: 'start', minHeight: 420, minWidth: 600, font: '14px/1.4 system-ui, sans-serif' }}>
      <button type="button" onClick={() => setOpen(true)} style={{ height: 34, padding: '0 14px', border: '1px solid #d0d7de', borderRadius: 9, background: '#fff', font: 'inherit' }}>
        Search
      </button>
      <p style={{ margin: 0, color: '#57606a' }}>{said}</p>
      <CommandPalette items={items} open={open} onOpenChange={setOpen} shortcut="" showIcons={false} />
    </div>
  );
}
