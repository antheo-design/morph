import { Component, cloneElement, isValidElement, useState, type ReactNode } from 'react';

/**
 * Assisted mode's fixture: refused on every web target for a reason of principle (Stamp is a class component that catches
 * errors, which no function does), so a stand-in writer has something to write.
 */
class Stamp extends Component<{ children: ReactNode }> {
  componentDidCatch(error: Error) {
    console.error(error);
  }
  render() {
    const { children } = this.props;
    return <>{isValidElement<{ className?: string }>(children) ? cloneElement(children, { className: 'text-emerald-700' }) : children}</>;
  }
}

export default function AssistStamp() {
  const [n, setN] = useState(0);
  return (
    <div className="flex w-56 flex-col gap-2 rounded-xl bg-white p-4 shadow">
      <button type="button" className="rounded bg-zinc-900 px-3 py-1 text-sm text-white" onClick={() => setN(n + 1)}>
        Add
      </button>
      <Stamp>
        <span>Count {n}</span>
      </Stamp>
    </div>
  );
}
