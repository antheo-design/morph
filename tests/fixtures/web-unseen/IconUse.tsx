import { useState } from 'react';
import { Icons } from './icons';
export function IconUse() {
  const [busy, setBusy] = useState(false);
  return <button onClick={() => setBusy(!busy)}>{busy ? <Icons.spinner className="spin" /> : <Icons.gitHub className="h-4 w-4" />}<Icons.logo className="logo" /> GitHub</button>;
}
