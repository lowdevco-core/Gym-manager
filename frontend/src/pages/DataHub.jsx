import {
  AlertTriangle, CheckCircle2, Database, Download, FileSpreadsheet, FileText, Loader2, Upload,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, exportUrl, fmtDate, rupees, today } from '../api'
import { useAuth, useBranch } from '../App'
import { FormSelect } from '../components/FormSelect'
import { Badge } from '../components/ui/badge'
import { refreshNavCounts } from '../lib/gym'
import { ErrorText, PageHeader } from '../ui'

function ImportSection() {
  const { branches, branchId } = useBranch()
  const [defaultBranch, setDefaultBranch] = useState('')
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(null)
  const [done, setDone] = useState(null)
  const [error, setError] = useState('')

  const chosenBranch = defaultBranch || (branchId !== 'all' ? branchId : '')

  const runDryRun = async (picked) => {
    if (!picked) return
    setFile(picked)
    setError('')
    setDone(null)
    setPreview(null)
    setBusy(true)
    const body = new FormData()
    body.append('file', picked)
    if (chosenBranch) body.append('branch', chosenBranch)
    try {
      const res = await fetch('/api/members/import/?dry_run=1', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'X-CSRFToken': document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '',
          ...(chosenBranch ? { 'X-Branch-Id': chosenBranch } : {}),
        },
        body,
      })
      const data = await res.json().catch(() => null)
      if (!data) throw new Error('Could not parse server response.')
      setPreview(data)
      if (data.errors?.length) {
        setError(`Found ${data.errors.length} row issue${data.errors.length === 1 ? '' : 's'} — fix the sheet before importing.`)
      }
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    } finally {
      setBusy(false)
    }
  }

  const commitImport = async () => {
    if (!file) return
    setBusy(true)
    setError('')
    const body = new FormData()
    body.append('file', file)
    if (chosenBranch) body.append('branch', chosenBranch)
    try {
      const res = await api('members/import/', { method: 'POST', body })
      setDone(res)
      setPreview(null)
      setFile(null)
      refreshNavCounts()
      toast.success(`Imported ${res.imported} members`)
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    } finally {
      setBusy(false)
    }
  }

  const formatRowError = (errObj) => {
    if (typeof errObj === 'string') return errObj
    return Object.entries(errObj)
      .map(([k, v]) => `${k}: ${[].concat(v).join(' ')}`)
      .join(' · ')
  }

  return (
    <section className="card space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Upload className="size-4 text-primary" /> Bulk member import (CSV / Excel)
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Migrate existing members from Excel registers or another gym app — including active plan expiry dates and carried-forward opening balances.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className="btn-ghost" href="/api/members/import-template/?fmt=xlsx" download>
            <FileSpreadsheet className="size-4" /> Excel template (.xlsx)
          </a>
          <a className="btn-ghost" href="/api/members/import-template/?fmt=csv" download>
            <FileText className="size-4" /> CSV template (.csv)
          </a>
        </div>
      </div>

      <div className="rounded-lg border bg-muted/40 p-3.5 text-xs text-muted-foreground">
        <div className="font-semibold text-foreground">Supported columns</div>
        <p className="mt-1">
          Required: <code>name</code>, <code>phone</code>, <code>plan</code>, <code>end_date</code>.
          Optional: <code>start_date</code>, <code>opening_balance</code> (rupees due — creates a non-GST opening due invoice),
          <code>branch</code>, <code>email</code>, <code>dob</code>, <code>gender</code>, <code>address</code>, <code>gstin</code>, <code>biometric_id</code>.
          Download the <b>.xlsx template</b> above — its second sheet lists your gym&apos;s exact active plan names and branches.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {branches.length > 1 && (
          <div>
            <label className="label" htmlFor="imp-br">Default branch (when column omitted)</label>
            <FormSelect
              id="imp-br"
              value={chosenBranch || String(branches[0]?.id ?? '')}
              onChange={setDefaultBranch}
              options={branches.map((b) => [String(b.id), b.name])}
            />
          </div>
        )}
        <div className={branches.length > 1 ? 'sm:col-span-2' : 'sm:col-span-3'}>
          <label className="label" htmlFor="imp-file">Upload filled CSV or Excel (.xlsx) file</label>
          <input
            id="imp-file"
            type="file"
            accept=".csv,.xlsx"
            className="input"
            disabled={busy}
            onChange={(e) => {
              const picked = e.target.files?.[0]
              e.target.value = ''
              runDryRun(picked)
            }}
          />
        </div>
      </div>

      {busy && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-primary" /> Validating rows…
        </div>
      )}

      <ErrorText>{error}</ErrorText>

      {done && (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 p-4 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
          <div>
            <div className="font-semibold">Imported {done.imported} members successfully</div>
            {done.opening_balance_total > 0 && (
              <p className="text-xs opacity-90">
                Created opening balance dues totaling <b>{rupees(done.opening_balance_total)}</b> in Dues.
              </p>
            )}
          </div>
        </div>
      )}

      {preview && (
        <div className="space-y-4 rounded-xl border p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="secondary">{preview.total_rows} rows found</Badge>
              <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">{preview.valid_count} valid</Badge>
              {preview.opening_balance_total > 0 && (
                <Badge variant="outline">Opening dues: {rupees(preview.opening_balance_total)}</Badge>
              )}
              {preview.errors?.length > 0 && (
                <Badge variant="destructive">{preview.errors.length} error{preview.errors.length === 1 ? '' : 's'}</Badge>
              )}
            </div>
            {preview.errors?.length === 0 && preview.valid_count > 0 && (
              <button type="button" className="btn" disabled={busy} onClick={commitImport}>
                <CheckCircle2 className="size-4" /> Confirm &amp; import {preview.valid_count} members
              </button>
            )}
          </div>

          {preview.errors?.length > 0 && (
            <div className="space-y-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-400">
                <AlertTriangle className="size-3.5" /> Rows with errors (all-or-nothing import: nothing has been saved yet)
              </div>
              <ul className="max-h-48 space-y-1 overflow-auto text-rose-700 dark:text-rose-300">
                {preview.errors.map((e, i) => (
                  <li key={i}><b>Row {e.row}:</b> {formatRowError(e.error)}</li>
                ))}
              </ul>
            </div>
          )}

          {preview.preview?.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-border bg-muted/40">
                  <tr>
                    <th className="th">Row</th>
                    <th className="th">Name</th>
                    <th className="th">Phone</th>
                    <th className="th">Plan</th>
                    <th className="th">Branch</th>
                    <th className="th">Period</th>
                    <th className="th text-right">Opening balance</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.preview.map((r) => (
                    <tr key={r.row} className="border-b border-border last:border-0">
                      <td className="td text-muted-foreground">{r.row}</td>
                      <td className="td font-medium">{r.name}</td>
                      <td className="td font-mono">{r.phone}</td>
                      <td className="td">{r.plan}</td>
                      <td className="td">{r.branch}</td>
                      <td className="td whitespace-nowrap">{fmtDate(r.start_date)} → {fmtDate(r.end_date)}</td>
                      <td className="td text-right font-medium">{r.opening_balance > 0 ? rupees(r.opening_balance) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.valid_count > preview.preview.length && (
                <p className="mt-2 text-xs text-muted-foreground">Showing first {preview.preview.length} rows of {preview.valid_count}.</p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function ExportCard({ title, description, path, params, supportsJson = false }) {
  return (
    <div className="card flex flex-col justify-between gap-4 p-4">
      <div>
        <h3 className="font-semibold">{title}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <a className="btn h-8 px-3 text-xs" href={exportUrl(path, { ...params, fmt: 'xlsx' })} download>
          <Download className="size-3.5" /> Excel (.xlsx)
        </a>
        <a className="btn-ghost h-8 px-3 text-xs" href={exportUrl(path, { ...params, fmt: 'csv' })} download>
          <FileText className="size-3.5" /> CSV
        </a>
        {supportsJson && (
          <a className="btn-ghost h-8 px-3 text-xs" href={exportUrl(path, { ...params, fmt: 'json' })} target="_blank" rel="noreferrer">
            JSON
          </a>
        )}
      </div>
    </div>
  )
}

export default function DataHub() {
  const { user } = useAuth()
  const { activeBranch, branchId } = useBranch()
  const [range, setRange] = useState({ from: today().slice(0, 8) + '01', to: today() })
  const scopeLabel = activeBranch ? activeBranch.name : 'All branches'

  return (
    <div className="space-y-6">
      <PageHeader
        title="Data import & export"
        subtitle={`Templates, bulk member migration, and accounting exports for ${user.gym.name}.`}
      >
        <Badge variant="outline" className="gap-1.5 px-3 py-1 text-xs">
          <Database className="size-3.5 text-primary" /> Scope: {scopeLabel}
        </Badge>
      </PageHeader>

      <ImportSection key={branchId} />

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Exports &amp; ledgers</h2>
            <p className="text-sm text-muted-foreground">Downloads automatically respect the selected branch filter ({scopeLabel}).</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div><label className="label" htmlFor="df">From</label><input id="df" type="date" className="input" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div>
            <div><label className="label" htmlFor="dt">To</label><input id="dt" type="date" className="input" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <ExportCard
            title="Members directory"
            description="Every member with Member ID, mobile, branch, active plan, expiry date, and current unpaid due."
            path="members/export/"
            params={{}}
          />
          <ExportCard
            title="Pending dues"
            description="Open unpaid invoices with days overdue, promise dates, and recovery notes."
            path="exports/dues/"
            params={{}}
          />
          <ExportCard
            title="Invoices & receipts"
            description={`All bills created between ${fmtDate(range.from)} and ${fmtDate(range.to)} with paid & due balances.`}
            path="exports/invoices/"
            params={range}
          />
          <ExportCard
            title="CA GST register"
            description="Invoice & credit-note tax register (CGST/SGST/IGST) ready for GSTR-1 filing."
            path="reports/gst/"
            params={range}
            supportsJson
          />
          <ExportCard
            title="Expenses ledger"
            description={`Categorized operating expenses between ${fmtDate(range.from)} and ${fmtDate(range.to)}.`}
            path="exports/expenses/"
            params={range}
          />
        </div>
      </section>
    </div>
  )
}
