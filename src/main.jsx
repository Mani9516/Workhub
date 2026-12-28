import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme, CssBaseline, Container, Paper, Stack, Typography, TextField, Button, Tabs, Tab, Alert, MenuItem, IconButton } from '@mui/material'

import Modules from './Modules.jsx'

let token = sessionStorage.getItem('t')
async function api(path, method = 'GET', body) {
  const r = await fetch('/api/' + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) })
  const d = await r.json().catch(() => null)
  if (r.status === 401 && path !== 'login') {  // expired or invalid token
    token = null; sessionStorage.removeItem('t'); window.dispatchEvent(new Event('signout'))
  }
  if (!r.ok) {
    const x = d?.detail
    throw new Error(typeof x === 'string' ? x : Array.isArray(x) ? `${x[0].loc.at(-1)}: ${x[0].msg}` : `The server returned error ${r.status}. Check the Vercel logs.`)
  }
  return d
}

// fields: [name, label, type or options]
function Form({ title, fields, action, onSubmit }) {
  const [n, setN] = useState(0), [busy, setBusy] = useState(false)  // a new key clears every field, dropdowns included
  const submit = async e => {
    e.preventDefault(); setBusy(true)
    const ok = await onSubmit(Object.fromEntries(new FormData(e.target)))
    setBusy(false); if (ok) setN(n + 1)
  }
  return <Box title={title}><Stack key={n} component="form" spacing={2} onSubmit={submit}>
    {fields.map(([n, label, t]) => Array.isArray(t)
      ? <TextField key={n} name={n} label={label} select defaultValue="" required>{t.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}</TextField>
      : <TextField key={n} name={n} label={label} type={t} required slotProps={{ inputLabel: { shrink: true } }} />)}
    <Button type="submit" variant="contained" disabled={busy}>{action}</Button>
  </Stack></Box>
}
const Box = ({ title, children }) => <Paper variant="outlined" sx={{ p: 3, mb: 2 }}><Typography variant="h6" mb={2}>{title}</Typography>{children}</Paper>
const Row = ({ text, children }) => <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} py={1}><span>{text}</span><span>{children}</span></Stack>

function App() {
  const [data, setData] = useState(null), [err, setErr] = useState(''), [tab, setTab] = useState('Leave')
  const [mode, setMode] = useState(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
  const theme = createTheme({ palette: { mode, primary: { main: mode === 'dark' ? '#6b93ff' : '#044cfb' } }, shape: { borderRadius: 14 }, typography: { fontFamily: 'Inter, system-ui, sans-serif', button: { textTransform: 'none', fontWeight: 700 }, h4: { fontWeight: 800 }, h6: { fontWeight: 800 } } })
  const logout = () => { token = null; sessionStorage.removeItem('t'); setData(null); setTab('Leave'); setErr('') }
  const load = async () => setData(await api('data'))
  useEffect(() => {
    const out = () => { setData(null); setTab('Leave') }
    addEventListener('signout', out)
    if (token) load().catch(e => setErr(e.message))
    return () => removeEventListener('signout', out)
  }, [])
  const run = async fn => { try { setErr(''); await fn(); await load(); return true } catch (e) { setErr(e.message); return false } }
  const send = (path, method, body) => run(() => api(path, method, body))

  let page
  if (!data) page = <Container maxWidth="xs" sx={{ pt: 8 }}>
    <Typography variant="h4">Welcome back</Typography><Typography mb={3}>Sign in to WorkhubRMS.</Typography>
    <Form title="Sign in" action="Sign in" fields={[['email', 'Work email', 'email'], ['password', 'Password', 'password']]}
      onSubmit={b => run(async () => { token = (await api('login', 'POST', b)).token; sessionStorage.setItem('t', token) })} />
  </Container>
  else {
    const { me, users, leaves, courses } = data, admin = me.role !== 'employee', isHr = me.role === 'hr'
    const name = id => users.find(u => u.id === id)?.name ?? me.name
    const people = users.filter(u => u.id !== me.id).map(u => [u.id, u.name])
    page = <Container maxWidth="md" sx={{ py: 3 }}>
      <Row text={<Typography variant="h4">WorkhubRMS</Typography>}>{me.name} <Button onClick={logout}>Sign out</Button></Row>
      <Tabs value={tab} onChange={(_, v) => { setTab(v); setErr('') }} variant="scrollable" sx={{ mb: 2 }}>
        {['Leave', 'Attendance', 'Expenses', 'Payroll', 'Courses', 'Goals', 'Profile', 'Policies', ...(admin ? ['Team'] : []), ...(isHr ? ['Onboarding'] : [])].map(t => <Tab key={t} value={t} label={t} />)}
      </Tabs>
      {tab === 'Leave' && <>
        <Box title="My balance">Earned {me.earned}, casual {me.casual}, sick {me.sick} days</Box>
        {admin && <Box title="Team leave calendar">{leaves.filter(l => l.status !== 'Rejected').sort((a, b) => a.start.localeCompare(b.start)).map(l => <Row key={l.id} text={`${l.start} to ${l.end}: ${name(l.user_id)}`}>{l.status}</Row>)}</Box>}
        <Box title="Requests">{leaves.map(l => <Row key={l.id} text={`${name(l.user_id)}: ${l.type}, ${l.start} to ${l.end} (${l.reason})`}>
          {admin && l.status === 'Pending' && l.user_id !== me.id && (isHr || !['Bereavement', 'Optional'].includes(l.type))
            ? ['Approved', 'Rejected'].map(s => <Button key={s} onClick={() => send('leaves/' + l.id, 'PATCH', { status: s })}>{s === 'Approved' ? 'Approve' : 'Reject'}</Button>)
            : l.status}</Row>)}</Box>
        <Form title="Apply for leave" action="Send for approval" onSubmit={b => send('leaves', 'POST', b)} fields={[['type', 'Leave type', ['Earned', 'Casual', 'Sick', 'Bereavement', 'Optional'].map(x => [x, x])], ['start', 'From', 'date'], ['end', 'To', 'date'], ['reason', 'Reason', 'text']]} />
      </>}
      {tab === 'Courses' && <Box title="Courses">{courses.map(c => <Row key={c.id} text={`${c.title} (${name(c.user_id)})`}>
        {c.progress}%{c.progress < 100 && c.user_id === me.id && <Button onClick={() => send('courses/' + c.id, 'PATCH', { progress: Math.min(99, c.progress + 25) })}>Add progress</Button>}
        {c.progress < 100 && isHr && <Button onClick={() => send('courses/' + c.id, 'PATCH', { progress: 100 })}>Mark complete</Button>}</Row>)}</Box>}
      {tab === 'Payroll' && <Box title="Payroll">{(isHr ? users : [me]).map(u => <Row key={u.id} text={u.name}>
        {u.paid ? 'Last paid ' + u.paid : 'Not paid yet'}{isHr && <Button onClick={() => send('payroll/' + u.id, 'POST')}>Mark this month paid</Button>}</Row>)}</Box>}
      <Modules tab={tab} data={data} send={send} Box={Box} Row={Row} Form={Form} />
      {tab === 'Team' && admin && <>
        <Box title="All employees">{users.map(u => <Row key={u.id} text={`${u.name}, ${u.email}`}>{u.role}</Row>)}</Box>
        <Form title="Add employee" action="Add employee" onSubmit={b => send('users', 'POST', b)} fields={[['name', 'Full name', 'text'], ['email', 'Work email', 'email'], ['password', 'Temporary password (8 or more characters)', 'password']]} />
        <Form title="Assign course" action="Assign course" onSubmit={b => send('courses', 'POST', b)} fields={[['user_id', 'Employee', people], ['title', 'Course title', 'text']]} />
        <Form title="Give leave" action="Give leave" onSubmit={({ id, ...b }) => send(`users/${id}/leave`, 'POST', b)} fields={[['id', 'Employee', people], ['type', 'Leave type', [['earned', 'Earned'], ['casual', 'Casual'], ['sick', 'Sick']]], ['days', 'Days', 'number']]} />
      </>}
    </Container>
  }
  return <ThemeProvider theme={theme}><CssBaseline />
    <IconButton onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')} sx={{ position: 'fixed', right: 8, bottom: 8, fontSize: 14 }}>{mode === 'dark' ? 'Light' : 'Dark'}</IconButton>
    {err && <Alert severity="error">{err}</Alert>}{page}
  </ThemeProvider>
}
createRoot(document.getElementById('root')).render(<App />)
