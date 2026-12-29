import React, { useState } from 'react';

const rules = {
  username: v => (v.length < 3 ? 'At least 3 characters' : null),
  email: v => (v.includes('@') ? null : 'Not an email'),
  terms: v => (v ? null : 'Required'),
};

function useForm(initial) {
  const [values, setValues] = useState(initial);
  const [touched, setTouched] = useState({});
  const errors = Object.fromEntries(Object.entries(rules).map(([k, rule]) => [k, rule(values[k])]).filter(([, e]) => e));
  const field = name => ({
    name,
    value: values[name],
    onChange: e => setValues({ ...values, [name]: e.target.value }),
    onBlur: () => setTouched({ ...touched, [name]: true }),
  });
  return { values, setValues, errors, touched, field, valid: Object.keys(errors).length === 0 };
}

const Field = ({ label, error, ...input }) => (
  <div style={{ marginBottom: 12 }}>
    <label style={{ display: 'block' }}>
      <div style={{ fontSize: 13 }}>{label}</div>
      <input {...input} style={{ width: '100%', boxSizing: 'border-box', padding: 8, border: `1px solid ${error ? 'red' : '#ccc'}`, borderRadius: 6 }} />
    </label>
    {error && <div style={{ color: 'red', fontSize: 12 }}>{error}</div>}
  </div>
);

export default function Signup() {
  const form = useForm({ username: '', email: '', terms: false });
  const [created, setCreated] = useState(false);
  if (created) return <h2>Hello {form.values.username}!</h2>;
  return (
    <form onSubmit={e => { e.preventDefault(); if (form.valid) setCreated(true); }}>
      <Field label="Username" {...form.field('username')} error={form.touched.username && form.errors.username} />
      <Field label="Email" type="email" {...form.field('email')} error={form.touched.email && form.errors.email} />
      <label>
        <input type="checkbox" checked={form.values.terms} onChange={e => form.setValues(v => ({ ...v, terms: e.target.checked }))} /> I accept the terms
      </label>
      <button disabled={!form.valid}>Create account</button>
    </form>
  );
}
