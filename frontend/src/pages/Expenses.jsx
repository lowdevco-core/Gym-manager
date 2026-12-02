import { FormSelect } from '@/components/FormSelect'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, fmtDate, rupees, today, toPaise } from '../api'
import { useBranch } from '../App'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ErrorText, PageHeader, useLoad } from '../ui'

const CATEGORIES = ['rent', 'salary', 'electricity', 'equipment', 'maintenance', 'marketing', 'other']

export default function Expenses() {
  const { branches, branchId } = useBranch()
  const monthStart = today().slice(0, 8) + '01'
  const [range, setRange] = useState({ from: monthStart, to: today() })
  const { data, error, reload } = useLoad(`expenses/?from=${range.from}&to=${range.to}`)
  const [form, setForm] = useState({ date: today(), category: 'rent', amount: '', note: '', branch: '' })
  const [photo, setPhoto] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [toDelete, setToDelete] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  const add = async (e) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    const chosenBranch = form.branch || (branchId !== 'all' ? branchId : '')
    const body = new FormData()
    Object.entries({ date: form.date, category: form.category, amount: toPaise(form.amount), note: form.note }).forEach(([k, v]) => body.append(k, v))
    if (chosenBranch) body.append('branch', chosenBranch)
    if (photo) body.append('bill_photo', photo)
    try {
      await api('expenses/', { method: 'POST', body })
      toast.success('Expense recorded')
      setForm({ ...form, amount: '', note: '' })
      setPhoto(null)
      e.target.reset()
      reload()
    } catch (e2) {
      setErr(e2.message)
      toast.error(e2.message)
    }
    setBusy(false)
  }
  const confirmDelete = async () => {
    if (!toDelete) return
    setDeleting(true)
    try {
      await api(`expenses/${toDelete.id}/`, { method: 'DELETE' })
      toast.success('Expense deleted')
      setToDelete(null)
      reload()
    } catch (e) {
      setErr(e.message)
      toast.error(e.message)
    } finally {
      setDeleting(false)
    }
  }
  const rows = data?.results ?? []
  const total = rows.reduce((s, x) => s + x.amount, 0)

  return (
    <div className="space-y-6">
      <PageHeader title="Expenses" />
      <form onSubmit={add} className="card grid gap-3 sm:grid-cols-5">
        <div><label className="label" htmlFor="ed">Date</label><input id="ed" type="date" required className="input" value={form.date} onChange={set('date')} /></div>
        <div><label className="label" htmlFor="ec">Category</label>
          <FormSelect id="ec" value={form.category} onChange={(v) => setForm({ ...form, category: v })} options={CATEGORIES.map((c) => [c, c[0].toUpperCase() + c.slice(1)])} /></div>
        <div><label className="label" htmlFor="ea">Amount ₹ *</label><input id="ea" type="number" min="0.01" step="0.01" required className="input" value={form.amount} onChange={set('amount')} /></div>
        <div className={branches.length > 1 ? '' : 'sm:col-span-2'}><label className="label" htmlFor="en">Note</label><input id="en" className="input" value={form.note} onChange={set('note')} /></div>
        {branches.length > 1 && (
          <div><label className="label" htmlFor="eb">Branch</label>
            <FormSelect id="eb" value={form.branch || (branchId !== 'all' ? branchId : '')} onChange={(v) => setForm({ ...form, branch: v })}
              options={[['', 'Default branch'], ...branches.map((b) => [String(b.id), b.name])]} /></div>
        )}
        <div className="sm:col-span-3"><label className="label" htmlFor="ep">Bill photo</label><input id="ep" type="file" accept="image/*" capture="environment" className="input" onChange={(e) => setPhoto(e.target.files[0])} /></div>
        <div className="flex items-end sm:col-span-2"><button className="btn w-full" disabled={busy}>Add expense</button></div>
        <div className="sm:col-span-5"><ErrorText>{err}</ErrorText></div>
      </form>

      <div className="flex flex-wrap items-end gap-2">
        <div><label className="label" htmlFor="rf">From</label><input id="rf" type="date" className="input" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div>
        <div><label className="label" htmlFor="rt">To</label><input id="rt" type="date" className="input" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
        <div className="ml-auto text-lg font-semibold">Total {rupees(total)}</div>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-border bg-muted/50"><tr><th className="th">Date</th><th className="th">Category</th>{branches.length > 1 && <th className="th">Branch</th>}<th className="th">Amount</th><th className="th">Note</th><th className="th">Bill</th><th className="th"></th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id} className="border-b border-border">
                <td className="td">{fmtDate(x.date)}</td><td className="td capitalize">{x.category}</td>
                {branches.length > 1 && <td className="td text-xs text-muted-foreground">{x.branch_name || '—'}</td>}
                <td className="td font-semibold">{rupees(x.amount)}</td><td className="td text-sm">{x.note}</td>
                <td className="td">{x.bill_photo && <a className="text-primary hover:underline" href={x.bill_photo} target="_blank" rel="noreferrer">View</a>}</td>
                <td className="td text-right"><button className="text-sm text-destructive hover:underline" onClick={() => setToDelete(x)}>Delete</button></td>
              </tr>
            ))}
            {data && rows.length === 0 && <tr><td colSpan={branches.length > 1 ? 7 : 6} className="td py-6 text-center text-muted-foreground">No expenses in this period.</td></tr>}
          </tbody>
        </table>
      </div>
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(open) => !open && setToDelete(null)}
        title={`Delete ${toDelete?.category} expense?`}
        description={toDelete ? `Remove ${rupees(toDelete.amount)} recorded on ${fmtDate(toDelete.date)}? This will be recorded in the activity log.` : ''}
        confirmLabel="Delete expense"
        busy={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
