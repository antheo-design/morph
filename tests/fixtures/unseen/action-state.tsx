import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';

type FormState = { ok: boolean; errors: Record<string, string> };

async function submitContact(_prev: FormState, data: FormData): Promise<FormState> {
  await new Promise((r) => setTimeout(r, 300));
  const errors: Record<string, string> = {};
  if (!data.get('name')) errors.name = 'Name is required';
  if (String(data.get('message') ?? '').length < 5) errors.message = 'Say a little more';
  return { ok: Object.keys(errors).length === 0, errors };
}

function Submit() {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className="rounded bg-black px-4 py-2 text-white">{pending ? 'Sending' : 'Send message'}</button>;
}

export function ContactForm() {
  const [state, action, pending] = useActionState(submitContact, { ok: false, errors: {} });
  if (state.ok) return <p role="status">Thank you, we will write back.</p>;
  return (
    <form action={action} className="grid gap-3 p-4" aria-busy={pending}>
      <input name="name" placeholder="Your name" className="border p-2" />
      {state.errors.name && <span className="text-red-600">{state.errors.name}</span>}
      <textarea name="message" placeholder="Message" className="border p-2" />
      {state.errors.message && <span className="text-red-600">{state.errors.message}</span>}
      <Submit />
    </form>
  );
}
