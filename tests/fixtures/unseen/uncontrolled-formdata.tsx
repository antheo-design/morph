import { useRef, useState } from 'react';

export function FeedbackForm({ onSend }: { onSend?: (v: Record<string, FormDataEntryValue>) => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [last, setLast] = useState('');
  return (
    <form
      ref={form}
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.currentTarget));
        onSend?.(data);
        setLast(`${data.name}: ${data.kind} in ${data.area}`);
        form.current?.reset();
      }}
    >
      <label>Name <input name="name" defaultValue="" required /></label>
      <div className="flex gap-4">
        <label><input type="radio" name="kind" value="idea" defaultChecked /> Idea</label>
        <label><input type="radio" name="kind" value="bug" /> Bug</label>
      </div>
      <label>
        Area
        <select name="area" defaultValue="search">
          <option value="search">Search</option>
          <option value="payments">Payments</option>
        </select>
      </label>
      <label>Details <textarea name="details" rows={4} /></label>
      <button type="submit">Submit feedback</button>
      {last && <output>{last}</output>}
    </form>
  );
}
