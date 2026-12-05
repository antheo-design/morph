import { useState } from 'react';
import { WebGLErrorBoundary } from '@/components/ui/liquid-glass-carousel-utils/webgl-error-boundary';

/** A host that changes the bridged class component's children from its own side. */
export default function BoundaryHost() {
  const [label, setLabel] = useState('Scene one');
  return (
    <div style={{ padding: 16, fontFamily: 'sans-serif' }}>
      <button type="button" onClick={() => setLabel('Scene two is ready')}>Change</button>
      <p>
        <WebGLErrorBoundary>{label}</WebGLErrorBoundary>
      </p>
    </div>
  );
}
