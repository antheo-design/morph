import { useState } from 'react';
import { Frame } from './Frame';

export function Demo() {
  const [paused, setPaused] = useState(false);
  return (
    <section>
      <button onClick={() => setPaused(!paused)}>toggle</button>
      <Frame paused={paused} label="Loading">
        <i>dot</i>
      </Frame>
    </section>
  );
}
