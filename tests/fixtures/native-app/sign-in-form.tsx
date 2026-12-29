import { useState, type FormEvent } from 'react';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';

interface Props {
  onSignIn?: (values: { email: string; password: string; remember: boolean }) => Promise<void> | void;
  forgotHref?: string;
}

export function SignInForm({ onSignIn, forgotHref = 'https://example.com/forgot' }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onSignIn?.({ email, password, remember });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto flex w-full max-w-sm flex-col gap-5 rounded-xl border border-zinc-200 bg-white p-6 shadow-sm">
      <div className="space-y-1 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Welcome back</h1>
        <p className="text-sm text-zinc-500">Sign in to your account to continue.</p>
      </div>
      <Field label="Email" type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} error={error} />
      <div className="relative">
        <Field label="Password" type={visible ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible((v) => !v)} className="absolute bottom-2.5 right-3 text-xs font-medium text-indigo-600">
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
      <div className="flex items-center justify-between text-sm">
        <label className="flex items-center gap-2 text-zinc-700">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-4 rounded border-zinc-300" />
          Remember me
        </label>
        <a href={forgotHref} className="font-medium text-indigo-600 hover:underline">
          Forgot password?
        </a>
      </div>
      <Button type="submit" disabled={busy || password.length === 0} className="w-full">
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className="text-center text-xs text-zinc-500">
        No account yet? <a href="https://example.com/join" className="text-indigo-600 underline">Create one</a>
      </p>
    </form>
  );
}
