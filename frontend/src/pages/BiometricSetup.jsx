import { Copy, Fingerprint, Plus, Trash2, Wifi, WifiOff } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, fmtDate } from '../api'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Badge } from '../components/ui/badge'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Switch } from '../components/ui/switch'
import { ErrorText, Modal, PageHeader, useLoad } from '../ui'

const STEPS = [
  ['Note the serial number', 'Menu → System Info → Device Info (also on the sticker at the back). Looks like CQZ7232560012.'],
  ['Add the machine here', 'Click "Add machine", type the serial number and give it a name like "Front door".'],
  ['Point the machine at Gymora', 'On the machine: Menu → Comm. → Cloud Server Setting (some eSSL models: ADMS). Enter the server address and port shown below, set "Enable Domain Name" on if you use a domain, and save.'],
  ['Match members to fingerprints', "Enroll each member on the machine using their Biometric ID as the User ID. It's on their profile; new members get one automatically (GYM-0121 → 121)."],
  ['Test it', 'Ask a member to punch. Within a minute the machine shows Online here and the member appears on the Check-in page.'],
]

function Copyable({ label, value }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2">
      <div><div className="text-xs text-muted-foreground">{label}</div><div className="font-mono text-sm font-semibold">{value}</div></div>
      <button className="btn-ghost h-8 px-2" aria-label={`Copy ${label}`} onClick={() => navigator.clipboard.writeText(value).then(() => toast.success(`${label} copied`))}><Copy className="size-3.5" /></button>
    </div>
  )
}

function AddDevice({ onClose, onDone }) {
  const [f, setF] = useState({ name: 'Front door', serial: '' })
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    try {
      await api('devices/', { method: 'POST', body: f })
      onDone()
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <Modal title="Add a biometric machine" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-1.5"><Label htmlFor="dn">Name</Label><Input id="dn" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="space-y-1.5"><Label htmlFor="ds">Serial number (SN) *</Label><Input id="ds" required className="font-mono uppercase" placeholder="CQZ7232560012" value={f.serial} onChange={(e) => setF({ ...f, serial: e.target.value })} /></div>
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">Add machine</button>
      </form>
    </Modal>
  )
}

export default function BiometricSetup() {
  const { data, error, reload } = useLoad('devices/')
  const { data: server } = useLoad('devices/setup/')
  const [adding, setAdding] = useState(false)
  const [toRemove, setToRemove] = useState(null)
  const [removing, setRemoving] = useState(false)
  const devices = data?.results ?? []
  const toggle = (d) => api(`devices/${d.id}/`, { method: 'PATCH', body: { is_active: !d.is_active } })
    .then(() => { reload(); toast.success(`${d.name} ${d.is_active ? 'paused' : 'enabled'}`) })
    .catch((e) => toast.error(e.message))
  const confirmRemove = async () => {
    if (!toRemove) return
    setRemoving(true)
    try {
      await api(`devices/${toRemove.id}/`, { method: 'DELETE' })
      toast.success(`${toRemove.name} removed`)
      setToRemove(null)
      reload()
    } catch (e) {
      toast.error(e.message)
    } finally {
      setRemoving(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Biometric machines" subtitle="Fingerprint / face machines (ZKTeco, eSSL) send every punch here as a check-in.">
        <button className="btn" onClick={() => setAdding(true)}><Plus className="size-4" /> Add machine</button>
      </PageHeader>
      <ErrorText>{error}</ErrorText>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-3 lg:col-span-3">
          {data && devices.length === 0 && (
            <div className="card flex flex-col items-center gap-3 py-12 text-center">
              <div className="rounded-2xl bg-primary/10 p-4"><Fingerprint className="size-8 text-primary" /></div>
              <div className="font-semibold">No machines yet</div>
              <p className="max-w-sm text-sm text-muted-foreground">Add your fingerprint machine and members can check in with a finger instead of at the desk.</p>
              <button className="btn" onClick={() => setAdding(true)}><Plus className="size-4" /> Add machine</button>
            </div>
          )}
          {devices.map((d) => (
            <div key={d.id} className="card flex flex-wrap items-center gap-4 p-4">
              <div className={`rounded-xl p-3 ${d.online ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-muted text-muted-foreground'}`}>
                {d.online ? <Wifi className="size-5" /> : <WifiOff className="size-5" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-semibold">{d.name}
                  <Badge variant={d.online ? 'default' : 'secondary'} className={d.online ? 'bg-emerald-600 text-white' : ''}>{d.online ? 'Online' : d.last_seen ? 'Offline' : 'Waiting for first contact'}</Badge>
                </div>
                <div className="text-sm text-muted-foreground"><span className="font-mono">{d.serial}</span>{d.last_seen && ` · last seen ${fmtDate(d.last_seen)} ${new Date(d.last_seen).toLocaleTimeString('en-IN', { timeStyle: 'short' })}`} · {d.punches} punches</div>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={d.is_active} onCheckedChange={() => toggle(d)} aria-label={`Accept punches from ${d.name}`} />
                <button className="btn-ghost h-8 px-2 text-destructive" onClick={() => setToRemove(d)} aria-label={`Remove ${d.name}`}><Trash2 className="size-4" /></button>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-4 lg:col-span-2">
          <div className="card space-y-3">
            <h2 className="font-semibold">Enter these on the machine</h2>
            {server && <><Copyable label="Server address" value={server.server} /><Copyable label="Server port" value={server.port} /></>}
            <p className="text-xs text-muted-foreground">The machine needs internet (LAN cable or Wi-Fi). It talks plain HTTP, so use the address your Gymora admin gives you for machines.</p>
          </div>
          <ol className="card space-y-4">
            {STEPS.map(([t, d], i) => (
              <li key={t} className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{i + 1}</span>
                <div><div className="text-sm font-semibold">{t}</div><p className="text-xs text-muted-foreground">{d}</p></div>
              </li>
            ))}
          </ol>
        </div>
      </div>
      {adding && <AddDevice onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); toast.success('Machine added. Now set it up using the steps.') }} />}
      <ConfirmDialog
        open={!!toRemove}
        onOpenChange={(open) => !open && setToRemove(null)}
        title={`Remove ${toRemove?.name}?`}
        description="Past check-ins stay on record, and new punches from this machine will be refused."
        confirmLabel="Remove machine"
        busy={removing}
        onConfirm={confirmRemove}
      />
    </div>
  )
}
