import './card-css.css';
import type { ReactNode } from 'react';
function Card({ title, featured, children, meta }: { title: string; featured?: boolean; children: ReactNode; meta: string[] }) {
  return <article className={['card', featured && 'featured'].filter(Boolean).join(' ')}><h3>{title}</h3><p>{children}</p><footer>{meta.map((m) => <span key={m}>{m}</span>)}</footer></article>;
}
export function Cards() {
  return <div><Card title="Basic" meta={['5 min', 'Easy']}>Boil the <strong>rice</strong> first.</Card><Card title="Chef pick" featured meta={['40 min', 'Hard']}>Toast the <strong>spices</strong> slowly.</Card></div>;
}
