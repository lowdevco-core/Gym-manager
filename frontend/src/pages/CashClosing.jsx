import { useState } from 'react'
import { api, fmtDate, rupees, toPaise } from '../api'
import { useAuth } from '../App'
import { ErrorText, PageHeader, useLoad } from '../ui'

export default function CashClosing() {
  const { user } = useAuth()
  const { data, error, reload } = useLoad('cash-closing/')
  const [counted, setCounted] = useState('')
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    try {
      await api('cash-closing/', { method: 'POST', body: { counted_cash: toPaise(counted), note } })
      setCounted('')
      setNote('')
      reload()
    } catch (e2) {
      setErr(e2.message)
    }
  }
  if (error) return <ErrorText>{error}</ErrorText>
  if (!data) return <p className="text-slate-500">Loading…</p>
  const diff = toPaise(counted) - data.system_cash_today
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="Day-end cash closing" />
      <div className="card">
        <p className="text-sm text-slate-600">Cash you recorded today</p>
        <p className="text-3xl font-semibold">{rupees(data.system_cash_today)}</p>
        {data.closed_today ? (
          <p className="mt-3 text-sm text-emerald-700">You&apos;ve closed cash for today.</p>
        ) : (
          <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-3">
            <div><label className="label" htmlFor="cc">Cash in hand ₹ *</label><input id="cc" type="number" min="0" step="0.01" required className="input" value={counted} onChange={(e) => setCounted(e.target.value)} /></div>
            <div className="sm:col-span-2"><label className="label" htmlFor="cn">Note (explain any difference)</label><input id="cn" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
            {counted !== '' && (
              <p className={`text-sm sm:col-span-3 ${diff === 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                Difference: {diff > 0 ? '+' : ''}{rupees(diff)} {diff === 0 ? '(matches)' : diff < 0 ? '(short)' : '(excess)'}
              </p>
            )}
            <ErrorText>{err}</ErrorText>
            <div className="sm:col-span-3"><button className="btn">Close today</button></div>
          </form>
        )}
      </div>
      <div className="card overflow-x-auto p-0">
        <h2 className="px-4 pt-3 font-semibold">{user.role === 'owner' ? 'All closings' : 'My closings'}</h2>
        <table className="w-full">
          <thead><tr><th className="th">Date</th><th className="th">Staff</th><th className="th">System</th><th className="th">Counted</th><th className="th">Difference</th><th className="th">Note</th></tr></thead>
          <tbody>
            {data.history.map((c) => (
              <tr key={c.id} className="border-t border-slate-100">
                <td className="td">{fmtDate(c.date)}</td><td className="td">{c.staff}</td>
                <td className="td">{rupees(c.system_cash)}</td><td className="td">{rupees(c.counted_cash)}</td>
                <td className={`td ${c.difference ? 'font-semibold text-rose-700' : 'text-emerald-700'}`}>{rupees(c.difference)}</td>
                <td className="td text-sm text-slate-600">{c.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
