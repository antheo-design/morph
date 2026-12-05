'use client';

import { useState } from 'react';

const TABS = ['Profile', 'Alerts', 'Billing'];

/**
 * A settings card with several kinds of control and no script of its own (auto-steps, v0.2 M1): tabs, a switch, a
 * labelled text field whose value is echoed, and a disclosure that reveals a checkbox. Mixed text is one template
 * string, so React renders one text node as every target does (text-node boundaries are another milestone's).
 */
export function AutoControls() {
  const [tab, setTab] = useState('Profile');
  const [email, setEmail] = useState(false);
  const [name, setName] = useState('');
  const [open, setOpen] = useState(false);
  const [beta, setBeta] = useState(false);

  function onKeyDown(key: string) {
    const i = TABS.indexOf(tab);
    if (key === 'ArrowRight') setTab(TABS[(i + 1) % TABS.length] ?? 'Profile');
    if (key === 'ArrowLeft') setTab(TABS[(i + TABS.length - 1) % TABS.length] ?? 'Profile');
  }

  return (
    <div className="flex w-80 flex-col gap-3 rounded-xl bg-white p-4 text-sm text-zinc-900 shadow">
      <div role="tablist" className="flex gap-1 rounded-lg bg-zinc-100 p-1" onKeyDown={(e) => onKeyDown(e.key)}>
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            tabIndex={tab === t ? 0 : -1}
            onClick={() => setTab(t)}
            className={`flex-1 rounded-md px-2 py-1 font-medium ${tab === t ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}
          >
            {t}
          </button>
        ))}
      </div>
      <p className="text-zinc-600">{`${tab} settings`}</p>
      <div className="flex items-center justify-between">
        <span>Email alerts</span>
        <button
          type="button"
          role="switch"
          aria-checked={email}
          aria-label="Email alerts"
          onClick={() => setEmail(!email)}
          className={`relative inline-flex h-6 w-11 items-center rounded-full p-0.5 ${email ? 'bg-emerald-600' : 'bg-zinc-300'}`}
        >
          <span className={`block h-5 w-5 rounded-full bg-white shadow ${email ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>
      <label className="flex flex-col gap-1">
        <span>Display name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="rounded-md border border-zinc-300 px-2 py-1" />
      </label>
      <p className="text-zinc-600">{`Hello, ${name || 'stranger'}`}</p>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="self-start rounded-md bg-zinc-900 px-3 py-1 font-medium text-white">
        {open ? 'Hide advanced' : 'Show advanced'}
      </button>
      {open && (
        <label className="flex items-center gap-2 rounded-md bg-zinc-50 p-2">
          <input type="checkbox" checked={beta} onChange={(e) => setBeta(e.target.checked)} />
          <span>{beta ? 'Beta features on' : 'Beta features off'}</span>
        </label>
      )}
    </div>
  );
}
