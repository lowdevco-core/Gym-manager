import { useState } from 'react'
import { exportUrl, modeLabel, rupees, today } from '../api'
import { useAuth, useBranch } from '../App'
import { ErrorText, PageHeader, useLoad } from '../ui'

function Table({ title, rows, name, empty = '—' }) {
  return (
    <div className="card">
      <h2 className="mb-2 font-semibold">{title}</h2>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">Nothing in this period.</p> : (
        <ul className="space-y-1 text-sm">
          {rows.map((r, i) => <li key={i} className="flex justify-between"><span className="capitalize">{r[name] ?? empty}</span><b>{rupees(r.total)}</b></li>)}
        </ul>
      )}
    </div>
  )
}

function Big({ label, value, tone = '' }) {
  return <div className="card"><div className="text-xs uppercase text-muted-foreground">{label}</div><div className={`text-2xl font-semibold ${tone}`}>{value}</div></div>
}

export default function Reports() {
  const { user } = useAuth()
  const { activeBranch } = useBranch()
  const [range, setRange] = useState({ from: today().slice(0, 8) + '01', to: today() })
  const qs = `from=${range.from}&to=${range.to}`
  const { data: r, error } = useLoad(`reports/?${qs}`)
  const g = r?.gst

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" subtitle={activeBranch ? `Filtered to ${activeBranch.name}` : 'All branches combined'}>
        <button className="btn-ghost no-print" onClick={() => window.print()}>Print / PDF</button>
        <a className="btn-ghost no-print" href={exportUrl('reports/gst/', { from: range.from, to: range.to, fmt: 'xlsx' })} download>GST Excel</a>
        <a className="btn no-print" href={exportUrl('reports/gst/', { from: range.from, to: range.to })}>GST register (CSV)</a>
      </PageHeader>
      <div className="no-print flex flex-wrap items-end gap-2">
        <div><label className="label" htmlFor="f">From</label><input id="f" type="date" className="input" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div>
        <div><label className="label" htmlFor="t">To</label><input id="t" type="date" className="input" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
      </div>
      <ErrorText>{error}</ErrorText>
      {r && (
        <>
          <p className="hidden text-sm print:block">{user.gym.name} · {range.from} to {range.to}</p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Big label="Collection" value={rupees(r.collection_total)} />
            <Big label="Expenses" value={rupees(r.expenses_total)} />
            <Big label="Profit" value={rupees(r.profit)} tone={r.profit < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'} />
            <Big label="Dues now" value={rupees(r.dues_now)} tone={r.dues_now > 0 ? 'text-rose-700 dark:text-rose-400' : ''} />
            <Big label="New joins" value={r.joins} />
            <Big label="Renewals" value={r.renewals} />
            <Big label="Not renewed" value={r.churned} />
          </div>
          {r.branch_comparison?.length > 1 && (
            <div className="card overflow-x-auto p-0">
              <div className="border-b border-border px-4 py-3">
                <h2 className="font-semibold">Branch-wise P&amp;L comparison</h2>
                {r.unallocated_expenses > 0 && (
                  <p className="text-xs text-muted-foreground">Note: {rupees(r.unallocated_expenses)} of expenses have no branch assigned.</p>
                )}
              </div>
              <table className="w-full text-sm">
                <thead className="border-b border-border bg-muted/40">
                  <tr>
                    <th className="th">Branch</th>
                    <th className="th text-right">Collections</th>
                    <th className="th text-right">Expenses</th>
                    <th className="th text-right">Net Profit</th>
                    <th className="th text-right">Dues</th>
                    <th className="th text-right">Active</th>
                    <th className="th text-right">New joins</th>
                  </tr>
                </thead>
                <tbody>
                  {r.branch_comparison.map((b) => (
                    <tr key={b.id} className="border-b border-border last:border-0">
                      <td className="td font-medium">{b.name} <span className="ml-1 font-mono text-xs text-muted-foreground">{b.code}</span></td>
                      <td className="td text-right">{rupees(b.collections)}</td>
                      <td className="td text-right">{rupees(b.expenses)}</td>
                      <td className={`td text-right font-semibold ${b.profit < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>{rupees(b.profit)}</td>
                      <td className="td text-right text-muted-foreground">{rupees(b.dues)}</td>
                      <td className="td text-right">{b.active_members}</td>
                      <td className="td text-right">{b.joins}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <Table title="Collection by mode" rows={r.collection_by_mode.map((x) => ({ ...x, mode: modeLabel(x.mode) }))} name="mode" />
            <Table title="Collection by staff" rows={r.collection_by_staff} name="staff" />
            <Table title="Expenses by category" rows={r.expenses_by_category} name="category" />
            <Table title="Billed by plan (before discounts)" rows={r.billed_by_item} name="plan__name" empty="Admission & other fees" />
            <div className="card md:col-span-2">
              <h2 className="mb-2 font-semibold">GST summary</h2>
              <table className="w-full text-sm">
                <thead><tr><th className="th"></th><th className="th text-right">Taxable</th><th className="th text-right">CGST</th><th className="th text-right">SGST</th><th className="th text-right">IGST</th><th className="th text-right">Total</th></tr></thead>
                <tbody>
                  <tr><td className="td">Invoices ({g.count})</td><td className="td text-right">{rupees(g.taxable)}</td><td className="td text-right">{rupees(g.cgst)}</td><td className="td text-right">{rupees(g.sgst)}</td><td className="td text-right">{rupees(g.igst)}</td><td className="td text-right">{rupees(g.total)}</td></tr>
                  <tr><td className="td">Less credit notes</td><td className="td text-right">{rupees(-g.cn_taxable)}</td><td className="td text-right">{rupees(-g.cn_cgst)}</td><td className="td text-right">{rupees(-g.cn_sgst)}</td><td className="td text-right">{rupees(-g.cn_igst)}</td><td className="td text-right">{rupees(-g.credit_notes)}</td></tr>
                  <tr className="border-t border-border font-semibold"><td className="td">Net GST payable</td><td colSpan="5" className="td text-right">{rupees(g.net_tax)}</td></tr>
                </tbody>
              </table>
              <p className="mt-2 text-xs text-muted-foreground">Share the GST register with your CA for GSTR-1. Trainer commissions are not deducted from profit yet.</p>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
