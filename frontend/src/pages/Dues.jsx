import { FormSelect } from '@/components/FormSelect'
import { CheckCircle2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { api, fmtDate, rupees } from '../api'
import { useAuth, useGymPath } from '../App'
import { ErrorText, Modal, PageHeader, useLoad } from '../ui'

function FollowUp({ row, onClose, onDone }) {
  const [promise, setPromise] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    try {
      await api(`invoices/${row.invoice}/followup/`, { method: 'POST', body: { promise_date: promise || null, note } })
      toast.success('Follow-up saved')
      onDone()
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <Modal title={`Follow-up · ${row.member_name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div><label className="label" htmlFor="pd">Promised to pay on</label><input id="pd" type="date" className="input" value={promise} onChange={(e) => setPromise(e.target.value)} /></div>
        <div><label className="label" htmlFor="nt">Note</label><input id="nt" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">Save</button>
      </form>
    </Modal>
  )
}

export default function Dues() {
  const { user } = useAuth()
  const toPath = useGymPath()
  const [sort, setSort] = useState('days')
  const { data, error, reload } = useLoad(`dues/?sort=${sort}`)
  const [row, setRow] = useState(null)
  const total = data?.reduce((s, r) => s + r.balance, 0) ?? 0
  return (
    <div>
      <PageHeader title={`Dues · ${rupees(total)}`}>
        <FormSelect className="w-44" value={sort} onChange={setSort} aria-label="Sort dues"
          options={[['days', 'Oldest first'], ['amount', 'Largest first']]} />
      </PageHeader>
      <ErrorText>{error}</ErrorText>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-border bg-muted/50">
            <tr><th className="th">Member</th><th className="th">Invoice</th><th className="th">Balance</th><th className="th">Days</th><th className="th">Promise</th><th className="th"></th></tr>
          </thead>
          <tbody>
            {data?.map((r) => {
              const late = r.promise_date && r.promise_date < new Date().toLocaleDateString('en-CA')
              return (
                <tr key={r.invoice} className="border-b border-border">
                  <td className="td"><Link className="font-medium text-primary hover:underline" to={toPath(`/members/${r.member}`)}>{r.member_name}</Link><div className="text-xs text-muted-foreground">{r.phone}</div></td>
                  <td className="td"><Link className="hover:underline" to={toPath(`/invoices/${r.invoice}`)}>{r.number}</Link><div className="text-xs text-muted-foreground">{fmtDate(r.date)}</div></td>
                  <td className="td font-semibold text-rose-700 dark:text-rose-400">{rupees(r.balance)}</td>
                  <td className={`td ${r.days > 30 ? 'font-semibold text-rose-700 dark:text-rose-400' : ''}`}>{r.days}</td>
                  <td className="td text-sm">
                    {r.promise_date ? <span className={late ? 'text-rose-700 dark:text-rose-400' : ''}>{fmtDate(r.promise_date)}{late && ' (missed)'}</span> : '—'}
                    {r.note && <div className="text-xs text-muted-foreground">{r.note}</div>}
                  </td>
                  <td className="td whitespace-nowrap text-right">
                    {user.gym.whatsapp_click_to_send && (
                      <><a className="btn-ghost h-8 px-2" href={r.whatsapp} target="_blank" rel="noreferrer" aria-label={`WhatsApp reminder to ${r.member_name}`}>WhatsApp</a>{' '}</>
                    )}
                    <button className="btn-ghost h-8 px-2" onClick={() => setRow(r)}>Follow-up</button>{' '}
                    <Link className="btn h-8 px-2" to={toPath(`/invoices/${r.invoice}`)}>Collect</Link>
                  </td>
                </tr>
              )
            })}
            {data?.length === 0 && (
              <tr>
                <td colSpan="6" className="td py-6 text-center text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
                    No pending dues
                  </span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {row && <FollowUp row={row} onClose={() => setRow(null)} onDone={() => { setRow(null); reload() }} />}
    </div>
  )
}
