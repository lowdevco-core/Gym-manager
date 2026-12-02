import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { fmtDate } from '../api'
import { useAuth, useGymPath } from '../App'
import { ErrorText, PageHeader, StatusBadge, useLoad } from '../ui'

const FILTERS = [['', 'All'], ['active', 'Active'], ['expiring', 'Expiring'], ['expired', 'Expired'], ['none', 'No plan']]

export default function Members() {
  const { user } = useAuth()
  const toPath = useGymPath()
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const page = params.get('page') ?? '1'
  const [q, setQ] = useState(params.get('q') ?? '')
  const nav = useNavigate()
  const qs = new URLSearchParams({ status, page, q: params.get('q') ?? '' })
  const { data, error } = useLoad(`members/?${qs}`)
  const setParam = (k, v) => {
    const p = new URLSearchParams(params)
    if (v) p.set(k, v)
    else p.delete(k)
    if (k !== 'page') p.delete('page')
    setParams(p)
  }

  return (
    <div>
      <PageHeader title="Members">
        {user.role === 'owner' && <Link to={toPath('/data')} className="btn-ghost">Import / Export</Link>}
        <Link to={toPath('/members/new')} className="btn">+ New member</Link>
      </PageHeader>
      <div className="mb-3 flex flex-wrap gap-2">
        <form onSubmit={(e) => { e.preventDefault(); setParam('q', q) }} className="flex gap-2">
          <input className="input w-64" placeholder="Search name, phone, ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search members" />
          <button className="btn-ghost">Search</button>
        </form>
        <Tabs value={status || 'all'} onValueChange={(v) => setParam('status', v === 'all' ? '' : v)}>
          <TabsList className="h-9">
            {FILTERS.map(([v, l]) => <TabsTrigger key={v || 'all'} value={v || 'all'}>{l}</TabsTrigger>)}
          </TabsList>
        </Tabs>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-border bg-muted/50">
            <tr>
              <th className="th hidden sm:table-cell">ID</th>
              <th className="th">Name</th>
              <th className="th">Phone</th>
              <th className="th hidden lg:table-cell">Branch</th>
              <th className="th hidden md:table-cell">Ends</th>
              <th className="th text-right sm:text-left">Status</th>
            </tr>
          </thead>
          <tbody>
            {data?.results.map((m) => (
              <tr key={m.id} className="cursor-pointer border-b border-border hover:bg-muted/50" onClick={() => nav(toPath(`/members/${m.id}`))}>
                <td className="td hidden font-mono text-xs text-muted-foreground sm:table-cell">{m.code}</td>
                <td className="td font-medium">
                  <Link to={toPath(`/members/${m.id}`)} onClick={(e) => e.stopPropagation()}>{m.name}</Link>
                  <div className="font-mono text-xs text-muted-foreground sm:hidden">{m.code}</div>
                </td>
                <td className="td whitespace-nowrap text-xs sm:text-sm">{m.phone}</td>
                <td className="td hidden whitespace-nowrap text-xs text-muted-foreground lg:table-cell">{m.branch_name || '—'}</td>
                <td className="td hidden whitespace-nowrap md:table-cell">{fmtDate(m.end_date)}</td>
                <td className="td text-right whitespace-nowrap sm:text-left"><StatusBadge status={m.status} /></td>
              </tr>
            ))}
            {data?.results.length === 0 && <tr><td colSpan="6" className="td py-6 text-center text-muted-foreground">No members found.</td></tr>}
          </tbody>
        </table>
      </div>
      {data && (data.next || data.previous) && (
        <div className="mt-3 flex justify-end gap-2">
          <button className="btn-ghost" disabled={!data.previous} onClick={() => setParam('page', String(+page - 1))}>Previous</button>
          <button className="btn-ghost" disabled={!data.next} onClick={() => setParam('page', String(+page + 1))}>Next</button>
        </div>
      )}
    </div>
  )
}
