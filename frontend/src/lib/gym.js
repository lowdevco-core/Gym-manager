export function gymUid(user) {
  return (user?.gym?.uid || user?.gym?.code || '').toLowerCase()
}

export function gymPath(user, path = '') {
  const uid = gymUid(user)
  const clean = path.startsWith('/') ? path : `/${path}`
  if (!uid) return clean
  return clean === '/' ? `/${uid}` : `/${uid}${clean}`
}

export function refreshNavCounts() {
  window.dispatchEvent(new Event('gymora:nav-counts'))
}

export function refreshBranches() {
  window.dispatchEvent(new Event('gymora:branches-change'))
}

export function refreshBranchData() {
  window.dispatchEvent(new Event('gymora:branch-change'))
}
