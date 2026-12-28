import { Stack, Button } from '@mui/material'

export async function save(filename, data) {
  if (window.claude) return (await window.claude.use('downloads'))?.save({ filename, data }).catch(() => {})
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = filename; a.click()
}
const locate = () => new Promise(done => navigator.geolocation
  ? navigator.geolocation.getCurrentPosition(p => done(p.coords.latitude.toFixed(4) + ', ' + p.coords.longitude.toFixed(4)), () => done('Location unavailable'), { timeout: 8000 })
  : done('Location unavailable'))
const money = ['gross', 'pf', 'esi', 'pt', 'tds', 'lwf']
const net = s => money.slice(1).reduce((n, k) => n - +s[k], +s.gross)
const csv = rows => rows.map(r => r.map(v => `"${String(v).replace(/^[=+\-@]/, "'$&").replaceAll('"', '""')}"`).join(',')).join('\n')

export default function Modules({ tab, data, send, Box, Row, Form }) {
  const { me, users, records = [] } = data, admin = me.role !== 'employee', isHr = me.role === 'hr'
  const name = id => users.find(u => u.id === id)?.name ?? me.name
  const everyone = users.map(u => [u.id, u.name])
  const add = (kind, { user_id, ...info }) => send('records/' + kind, 'POST', { info, ...(user_id && { user_id }) })
  const salary = id => records.filter(r => r.kind === 'salary' && r.user_id === id).at(-1)?.info
  const list = (title, kind) => <Box title={title}>{records.filter(r => r.kind === kind).map(r =>
    <Row key={r.id} text={(kind === 'policy' ? '' : name(r.user_id) + ': ') + Object.values(r.info).join(' · ')}>
      {r.status === 'Pending' && r.user_id !== me.id && (kind === 'profile' ? isHr : admin)
        ? ['Approved', 'Rejected'].map(s => <Button key={s} onClick={() => send('records/' + r.id, 'PATCH', { status: s })}>{s === 'Approved' ? 'Approve' : 'Reject'}</Button>)
        : r.status === 'Open' && isHr ? <Button onClick={() => send('records/' + r.id, 'PATCH', { status: 'Done' })}>Mark done</Button>
        : r.status !== 'Active' && r.status}</Row>)}</Box>
  const form = (title, kind, fields, action = 'Submit') => <Form title={title} action={action} fields={fields} onSubmit={v => add(kind, v)} />
  const who = ['user_id', 'Employee', everyone]

  if (tab === 'Attendance') return <>
    <Box title="Check in"><Button variant="contained" onClick={async () => add('attendance', { date: new Date().toLocaleDateString('en-CA'), time: new Date().toLocaleTimeString(), location: await locate() })}>Check in now</Button></Box>
    {list('Attendance', 'attendance')}{list('Missed punch requests', 'regularize')}
    {form('Fix a missed punch', 'regularize', [['date', 'Date', 'date'], ['time', 'Time', 'time'], ['reason', 'Reason', 'text']])}
    {list('Overtime', 'overtime')}{form('Request overtime', 'overtime', [['date', 'Date', 'date'], ['hours', 'Hours', 'number'], ['reason', 'Reason', 'text']])}
    {list('Shift roster', 'shift')}{admin && form('Add shift', 'shift', [who, ['date', 'Date', 'date'], ['shift', 'Shift', [['Morning', 'Morning'], ['Evening', 'Evening'], ['Night', 'Night']]]], 'Add shift')}
  </>
  if (tab === 'Expenses') return <>{list('Claims', 'expense')}{form('New claim', 'expense', [['date', 'Date', 'date'], ['amount', 'Amount (₹)', 'number'], ['details', 'Details and bill number', 'text']])}</>
  if (tab === 'Goals') return <>{list('Goals and feedback', 'goal')}{admin && form('Add check-in', 'goal', [who, ['goal', 'Goal or OKR', 'text'], ['feedback', 'Feedback', 'text']], 'Save')}</>
  if (tab === 'Profile') return <>{list('Detail changes', 'profile')}{form('Update my details', 'profile', [['phone', 'Phone', 'tel'], ['address', 'Address', 'text'], ['emergency', 'Emergency contact', 'text']], 'Send to HR')}</>
  if (tab === 'Policies') return <>{list('Company policies', 'policy')}{isHr && form('Publish policy', 'policy', [['title', 'Title', 'text'], ['rule', 'Rule', 'text']], 'Publish')}</>
  if (tab === 'Onboarding') return <>{list('Onboarding and offboarding tasks', 'checklist')}
    {form('Add task', 'checklist', [who, ['stage', 'Stage', [['Onboarding', 'Onboarding'], ['Offboarding', 'Offboarding']]], ['task', 'Task', 'text']], 'Add task')}
    {list('Access removed', 'revoke')}{form('Remove access', 'revoke', [['user_id', 'Employee', everyone.filter(([id]) => id !== me.id)], ['reason', 'Reason', 'text']], 'Remove access')}</>
  if (tab === 'Payroll') {
    const month = new Date().toLocaleDateString('en-CA').slice(0, 7), s = salary(me.id)
    return <>
      <Box title="My payslip">{s ? <Stack spacing={1} alignItems="flex-start">
        <span>Gross ₹{s.gross}, net ₹{net(s)}. Projected yearly TDS ₹{s.tds * 12}</span>
        <Button variant="outlined" onClick={() => save(`payslip-${month}.csv`, csv([['Employee', 'Month', ...money, 'net'], [me.name, month, ...money.map(k => s[k]), net(s)]]))}>Download payslip</Button></Stack> : 'HR has not added your salary yet.'}</Box>
      {isHr && <>{form('Set monthly salary and deductions', 'salary', [who, ...money.map(k => [k, k === 'gross' ? 'Gross (₹)' : k.toUpperCase() + ' (₹)', 'number'])], 'Save')}
        <Box title="Audit report"><Button onClick={() => save(`payroll-${month}.csv`, csv([['Employee', ...money, 'net', 'last paid'], ...users.filter(u => salary(u.id)).map(u => [u.name, ...money.map(k => salary(u.id)[k]), net(salary(u.id)), u.paid])]))}>Download payroll CSV</Button></Box></>}
    </>
  }
  return null
}
