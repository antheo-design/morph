import { useActionState, useOptimistic, useRef, useState, startTransition, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

function Submit({ children }: { children: ReactNode }) {
  const { pending, data } = useFormStatus();
  return <button type="submit" disabled={pending}>{pending ? `Sending ${String(data?.get('text') ?? '')}` : children}</button>;
}
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function Chat({ onSend }: { onSend?: (text: string) => void }) {
  const [messages, setMessages] = useState<{ text: string; sending?: boolean }[]>([{ text: 'hello' }]);
  const [shown, addShown] = useOptimistic(messages, (state, text: string) => [...state, { text, sending: true }]);
  const form = useRef<HTMLFormElement>(null);
  async function send(data: FormData) {
    const text = String(data.get('text'));
    addShown(text);
    await wait(5);
    onSend?.(text);
    setMessages((all) => [...all, { text }]);
  }
  return (
    <div>
      <ul>{shown.map((m, i) => <li key={i}>{m.text}{m.sending ? ' …' : ''}</li>)}</ul>
      <form ref={form} action={send} className="row">
        <input name="text" aria-label="Text" />
        <Submit>Send</Submit>
      </form>
    </div>
  );
}
export function Login() {
  const [state, submit, isPending] = useActionState(async (previous: { error: string; tries: number }, data: FormData) => {
    await wait(1);
    if (!data.get('email')) return { error: 'Email is needed', tries: previous.tries + 1 };
    return { error: '', tries: previous.tries };
  }, { error: '', tries: 0 });
  const [plan, setPlan] = useState('free');
  return (
    <form action={submit}>
      <input name="email" aria-label="Email" />
      <input name="plan" aria-label="Plan" value={plan} onChange={(e) => setPlan(e.target.value)} />
      <button disabled={isPending}>{isPending ? 'Wait' : 'Log in'}</button>
      {state.error && <p role="alert">{state.error} {state.tries}</p>}
    </form>
  );
}
export function Two({ action }: { action?: string | ((data: FormData) => void) }) {
  const [log, setLog] = useState('');
  return (
    <div>
      <form action={(data) => setLog(`save ${data.get('title')} ${data.get('how')}`)}>
        <input name="title" aria-label="Title" defaultValue="a" />
        <button name="how" value="quick">Save</button>
        <button formAction={async (data) => { setLog(`drop ${data.get('title')}`); }}>Drop</button>
      </form>
      <form action={action} aria-label="Other"><button>Other</button></form>
      <button onClick={() => startTransition(() => setLog(''))}>Clear</button>
      <p>{log}</p>
    </div>
  );
}
