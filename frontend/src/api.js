let activeBranchId = ''

export function setRequestBranchId(bid) {
  activeBranchId = bid && bid !== 'all' ? String(bid) : ''
}

export function getRequestBranchId() {
  return activeBranchId
}

export function exportUrl(path, params = {}) {
  const qs = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
  })
  if (activeBranchId) qs.set('branch', activeBranchId)
  const q = qs.toString()
  return q ? `/api/${path}?${q}` : `/api/${path}`
}

function csrf() {
  return document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? ''
}

export async function api(path, { method = 'GET', body } = {}) {
  const isForm = body instanceof FormData
  const res = await fetch(`/api/${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'X-CSRFToken': csrf() } : {}),
      ...(activeBranchId ? { 'X-Branch-Id': activeBranchId } : {}),
    },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  })
  const data = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) throw new Error(errorText(data) || `Request failed (${res.status})`)
  return data
}

function errorText(data) {
  if (!data) return ''
  if (typeof data === 'string') return data
  if (data.detail) return data.detail
  return Object.entries(data)
    .map(([k, v]) => `${k === 'non_field_errors' ? '' : k + ': '}${[].concat(v).join(' ')}`)
    .join(' | ')
}

// Money is stored in paise on the server; the UI works in rupees.
export const rupees = (paise) =>
  ((paise ?? 0) < 0 ? '-₹' : '₹') + (Math.abs(paise ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
export const toPaise = (r) => Math.round(Number(r || 0) * 100)

export const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

export const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD in local time

// 'upi' -> 'UPI' etc. for anything the server sends as a raw mode code
export const modeLabel = (m) => Object.fromEntries([...PAYMENT_MODES, ['razorpay', 'Razorpay (online)']])[m] ?? m
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export const PAYMENT_MODES = [
  ['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank transfer'], ['cheque', 'Cheque'],
]

// Same format as Gym.upi_link on the server: opens GPay/PhonePe/Paytm with payee and amount filled in.
export const upiLink = (gym, paise, note) =>
  'upi://pay?' + new URLSearchParams({ pa: gym.upi_id, pn: gym.name.slice(0, 50), am: (paise / 100).toFixed(2), cu: 'INR', tn: note.slice(0, 50) })
