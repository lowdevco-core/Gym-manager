import { useEffect, useState } from 'react'
import { api } from '../api'

// Chrome/Edge/Android fire this before showing their own install UI; we keep it for an "Install app" button.
let installEvent = null
const installListeners = new Set()
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  installEvent = e
  installListeners.forEach((f) => f())
})
window.addEventListener('appinstalled', () => { installEvent = null; installListeners.forEach((f) => f()) })

export function registerServiceWorker() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
}

const b64ToBytes = (s) => Uint8Array.from(atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone

/** Push + install state for one app. `path` is the subscribe API: 'push/subscribe/' (staff) or 'm/push/' (member).
 * state: 'unsupported' | 'ios-install' (iPhone needs Add to Home Screen first) | 'off' | 'denied' | 'on' */
export function usePwa(path) {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window
  const [state, setState] = useState(() => !supported ? (isIos && !standalone ? 'ios-install' : 'unsupported')
    : Notification.permission === 'denied' ? 'denied' : 'off')
  const [canInstall, setCanInstall] = useState(!!installEvent)

  useEffect(() => {
    const f = () => setCanInstall(!!installEvent)
    installListeners.add(f)
    return () => installListeners.delete(f)
  }, [])

  useEffect(() => {
    if (!supported || Notification.permission === 'denied') return
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => {
        if (!sub) return
        setState('on')
        api(path, { method: 'POST', body: sub.toJSON() }).catch(() => {}) // re-link this phone to whoever is logged in now
      })
  }, [path, supported])

  const enable = async () => {
    const { key } = await api('push/key/')
    if (!key) throw new Error('Notifications are not set up on the server yet.')
    if ((await Notification.requestPermission()) !== 'granted') {
      setState(Notification.permission === 'denied' ? 'denied' : 'off')
      return
    }
    const reg = await navigator.serviceWorker.ready
    const sub = (await reg.pushManager.getSubscription())
      || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }))
    await api(path, { method: 'POST', body: sub.toJSON() })
    setState('on')
  }

  const disable = async () => {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription()
    if (sub) {
      await api(path, { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => {})
      await sub.unsubscribe()
    }
    setState('off')
  }

  const install = async () => {
    if (!installEvent) return
    installEvent.prompt()
    await installEvent.userChoice
    installEvent = null
    setCanInstall(false)
  }

  return { state, enable, disable, canInstall, install }
}

/** Call before logging out so a shared/borrowed phone stops getting this person's notifications. */
export async function forgetPush(path) {
  try {
    const reg = await navigator.serviceWorker?.getRegistration()
    const sub = await reg?.pushManager?.getSubscription()
    if (!sub) return
    await api(path, { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => {})
    await sub.unsubscribe()
  } catch { /* logging out must never fail because of push */ }
}
