import React, { useEffect, useState } from 'react'

const withLoading = (Wrapped, text = 'Loading…') => {
  const WithLoading = ({ isLoading, ...props }) => (isLoading ? <p style={{ color: 'gray' }}>{text}</p> : <Wrapped {...props} />)
  WithLoading.displayName = `withLoading(${Wrapped.displayName || Wrapped.name || 'Component'})`
  return WithLoading
}

const People = ({ people, onReload }) => (
  <div>
    {people.map(({ id, name, role }) => (
      <div key={id} style={{ display: 'flex', gap: 12, padding: '8px 0' }}>
        <div style={{ width: 32, height: 32, borderRadius: '50%', background: `hsl(${id * 90}, 70%, 80%)`, display: 'grid', placeItems: 'center' }}>{name[0]}</div>
        <div>
          <div>{name}</div>
          <div style={{ fontSize: 12, color: '#666' }}>{role}</div>
        </div>
      </div>
    ))}
    <button onClick={onReload}>Reload</button>
  </div>
)

const PeopleWithLoading = withLoading(People, 'Loading people…')

export default function Team() {
  const [data, setData] = useState(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    setData(null)
    const t = setTimeout(() => setData([{ id: 1, name: 'Ana', role: 'Design' }, { id: 2, name: 'Bo', role: 'Engineering' }].slice(0, turn + 1)), 400)
    return () => clearTimeout(t)
  }, [turn])
  return <PeopleWithLoading isLoading={!data} people={data} onReload={() => setTurn(t => t + 1)} />
}
