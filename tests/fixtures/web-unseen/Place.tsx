import { useState } from 'react';
export function Place() {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('Ada');
  const [shown, setShown] = useState(false);
  const [step, setStep] = useState(0);
  const save = () => setEditing(false);
  return (
    <div>
      <p>{name}</p>
      {editing ? <button className="on" onClick={() => { setName(name + '!'); setEditing(false); }}>Save</button> : <button type="button" onClick={() => setEditing(true)}>Edit <b>it</b></button>}
      {editing ? <button onClick={save}>Stop</button> : <button onClick={() => setStep(9)} disabled={step === 9}>Nine</button>}
      {shown ? <input aria-label="Pass" type="text" value={name} onChange={(e) => setName(e.target.value)} /> : <input aria-label="Pass" type="password" value={name} onChange={(e) => setName(e.target.value)} />}
      <button onClick={() => setShown(!shown)}>Show</button>
      {step === 0 ? <button onClick={() => setStep(1)}>One</button> : step === 1 ? <button onClick={() => setStep(2)}>Two</button> : <a href="#x" onClick={() => setStep(0)}>Back</a>}
    </div>
  );
}
