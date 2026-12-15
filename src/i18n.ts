import { useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'

export type Lang = 'tr' | 'en'

const KEY = 'magi.lang'
const saved = localStorage.getItem(KEY)
let current: Lang = saved === 'tr' || saved === 'en' ? saved : navigator.language.toLowerCase().startsWith('tr') ? 'tr' : 'en'
document.documentElement.lang = current
// backend messages, menus and the prompts sent to Claude follow the UI language
const tell = (l: Lang) => void invoke('set_lang', { lang: l }).catch(() => {})
tell(current)
const listeners = new Set<() => void>()

export const getLang = () => current

export function setLang(l: Lang) {
  current = l
  localStorage.setItem(KEY, l)
  document.documentElement.lang = l
  tell(l)
  listeners.forEach((f) => f())
}

/** Re-render on a language change (App calls this, so the whole tree follows). */
export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    getLang,
  )
}

/** The text in the current language: L('Türkçe', 'English'). */
export function L(tr: string, en: string): string {
  return current === 'en' ? en : tr
}
