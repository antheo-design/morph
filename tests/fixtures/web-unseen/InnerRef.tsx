import React, { useRef, useState } from 'react';
const Stage = React.memo(
  React.forwardRef<HTMLDivElement, { label: string }>(function Stage({ label }, ref) {
    return <section><div ref={ref}>{label}</div></section>;
  }),
);
export function InnerRef() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState('none');
  const measure = () => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    stageEl.getBoundingClientRect();
    setW(stageEl.tagName);
  };
  return (
    <div>
      <Stage ref={stageRef} label="stage" />
      <button type="button" onClick={measure}>measure {w}</button>
    </div>
  );
}
