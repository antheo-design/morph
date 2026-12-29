import { useState } from 'react'
import './bem-newsletter.css'

export default function Newsletter() {
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState('idle')

  const submit = e => {
    e.preventDefault()
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) return setStatus('invalid')
    setStatus('done')
  }

  if (status === 'done') {
    return <div className="newsletter newsletter--done">Thanks! We sent a link to <b>{email}</b>.</div>
  }

  return (
    <form className="newsletter" onSubmit={submit} noValidate>
      <h3 className="newsletter__title">Stay in the loop</h3>
      <div className={'newsletter__row' + (status === 'invalid' ? ' newsletter__row--error' : '')}>
        <input
          className="newsletter__input"
          type="email"
          placeholder="you@example.com"
          value={email}
          onChange={e => {
            setEmail(e.target.value)
            setStatus('idle')
          }}
        />
        <button className="newsletter__button" type="submit">Subscribe</button>
      </div>
      {status === 'invalid' && <p className="newsletter__error">Please enter a valid email.</p>}
    </form>
  )
}
