import { createContext, useContext, useEffect, useState } from 'react'

// Light / dark / system. index.html applies the saved choice before first paint, so pages never flash.
const ThemeCtx = createContext(null)
const media = () => window.matchMedia('(prefers-color-scheme: dark)')

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => localStorage.getItem('theme') || 'system')
  const [systemDark, setSystemDark] = useState(() => media().matches)

  useEffect(() => {
    const m = media()
    const onChange = (e) => setSystemDark(e.matches)
    m.addEventListener('change', onChange)
    return () => m.removeEventListener('change', onChange)
  }, [])

  const resolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme
  useEffect(() => { document.documentElement.classList.toggle('dark', resolvedTheme === 'dark') }, [resolvedTheme])

  const setTheme = (t) => {
    if (t === 'system') localStorage.removeItem('theme')
    else localStorage.setItem('theme', t)
    setThemeState(t)
  }
  return <ThemeCtx.Provider value={{ theme, setTheme, resolvedTheme }}>{children}</ThemeCtx.Provider>
}

export const useTheme = () => useContext(ThemeCtx)
