import * as React from 'react';
interface ClockProps { running: boolean; onTick?: (n: number) => void }
interface ClockState { seconds: number; changes: number; lastRunning: boolean }
function Clock(props: ClockProps) {
  const [state, setState] = React.useState<ClockState>(() => ({ seconds: 0, changes: 0, lastRunning: props.running }));
  if (props.running !== state.lastRunning) setState((last) => ({ ...last, lastRunning: props.running, changes: last.changes + 1 }));
  const timer = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const now = React.useRef({ props, state });
  now.current = { props, state };
  const afterwards = React.useRef<(() => void)[]>([]);
  function start() { timer.current = setInterval(tick, 1000); }
  function stop() { if (timer.current) clearInterval(timer.current); timer.current = null; }
  function tick() { afterwards.current.push(() => now.current.props.onTick?.(now.current.state.seconds)); setState((s) => ({ ...s, seconds: s.seconds + 1 })); }
  React.useLayoutEffect(() => { start(); return () => { stop(); }; }, []);
  const before = React.useRef({ running: props.running });
  React.useLayoutEffect(() => {
    const prev = before.current;
    before.current = { running: props.running };
    if (prev.running !== props.running) props.running ? start() : stop();
  }, [props.running]);
  React.useLayoutEffect(() => { const run = afterwards.current; afterwards.current = []; for (const one of run) one(); }, [state]);
  return <p className="font-mono text-3xl">{String(Math.floor(state.seconds / 60)).padStart(2, '0')}:{String(state.seconds % 60).padStart(2, '0')} ({state.changes} changes)</p>;
}
export function ClockPanel() {
  const [running, setRunning] = React.useState(true);
  const [last, setLast] = React.useState(0);
  return (
    <div className="space-y-2 p-4">
      <Clock running={running} onTick={setLast} />
      <p>Last tick {last}</p>
      <button className="rounded border px-3 py-1" onClick={() => setRunning((r) => !r)}>{running ? 'Pause' : 'Resume'}</button>
    </div>
  );
}
