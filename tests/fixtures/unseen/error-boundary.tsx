import React, { useState, type ErrorInfo, type ReactNode } from 'react';

interface Props { children: ReactNode; fallback: (error: Error, reset: () => void) => ReactNode }

class ErrorBoundary extends React.Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(_error: Error, _info: ErrorInfo) { /* sent to the error service */ }
  reset = () => this.setState({ error: null });
  render() {
    return this.state.error ? this.props.fallback(this.state.error, this.reset) : this.props.children;
  }
}

function Report({ broken }: { broken: boolean }) {
  if (broken) throw new Error('Report 7 is not ready');
  return <p className="text-green-700">Report 6: 1,204 visits</p>;
}

export function App() {
  const [broken, setBroken] = useState(false);
  return (
    <main className="p-4">
      <h1 className="text-xl font-bold">Reports</h1>
      <ErrorBoundary
        fallback={(error, reset) => (
          <div role="alert" className="rounded bg-red-50 p-3 text-red-800">
            <p>Something went wrong: {error.message}</p>
            <button onClick={() => { setBroken(false); reset(); }}>Try again</button>
          </div>
        )}
      >
        <Report broken={broken} />
        <button onClick={() => setBroken(true)}>Load report</button>
      </ErrorBoundary>
    </main>
  );
}
