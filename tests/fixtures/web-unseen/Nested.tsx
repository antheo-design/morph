import { memo, useState } from 'react';
type Note = { id: number; title: string; tags: [string, string]; by: { name: string; age?: number } };
const Row = ({ note: { id, title, tags: [first], by: { name, age = 3 } }, onDrop }: { note: Note; onDrop: (id: number) => void }) => (
  <li><b>{title}</b> {first} {name} {age} <button onClick={() => onDrop(id)}>Drop</button></li>
);
const Memoed = memo(function Memoed({ size: { w, h } = { w: 1, h: 2 } }: { size?: { w: number; h: number } }) {
  const area = w * h;
  return <i>{area}</i>;
});
function useNote(n: Note) { const { by: { name } } = n; return name.toUpperCase(); }
export function Nested() {
  const [notes, setNotes] = useState<Note[]>([{ id: 1, title: 'a', tags: ['x', 'y'], by: { name: 'Ann' } }, { id: 2, title: 'b', tags: ['z', 'w'], by: { name: 'Bo', age: 9 } }]);
  const [w, setW] = useState(2);
  const { by: { name }, title } = notes[0] ?? { title: 'none', by: { name: '-' } };
  const shout = useNote(notes[0] ?? { id: 0, title: '', tags: ['', ''], by: { name: 'none' } });
  return <div><p>{title} {name} {shout}</p><ul>{notes.map((n) => <Row key={n.id} note={n} onDrop={(id) => setNotes((all) => all.filter((x) => x.id !== id))} />)}</ul><Memoed /><Memoed size={{ w, h: 5 }} /><button onClick={() => setW(w + 1)}>Wider</button></div>;
}
