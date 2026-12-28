import { useSyncExternalStore } from 'react'

/**
 * "Quick recording" (the home-screen widget's aiplanner://record link, or holding
 * the bubble): asks the floating capture toolbar to open and start recording.
 * One request at a time, taken once: this outlives the window (Back closes it, the
 * process stays), and a request left here started the mic by itself the next time
 * the app was opened from its icon (bug fix, 2026-12-29).
 */
export interface QuickRequest {
  id: number
  /** Started by holding the bubble (letting go saves it) - not by the widget. */
  held: boolean
  at: number
}
let lastId = 0
let current: QuickRequest | null = null
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())

/** A request nobody took (signed out, no window) is dropped after this long: the mic never starts out of the blue. */
const MAX_AGE_MS = 60_000

export function requestQuickRecording(held = false) {
  current = { id: ++lastId, held, at: Date.now() }
  changed()
}

/** The toolbar has it: true once per request, and only while it's fresh. */
export function takeQuickRecording(request: QuickRequest): boolean {
  if (current?.id !== request.id) return false
  current = null
  changed()
  return Date.now() - request.at < MAX_AGE_MS
}

export function useQuickRecording(): QuickRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
  )
}

/** Let go after holding the bubble: send the recording (Save) - or drop it when the finger slid away first. */
type Release = (cancel: boolean) => void
const releaseListeners = new Set<Release>()
export function releaseQuickRecording(cancel: boolean) {
  releaseListeners.forEach((l) => l(cancel))
}
export function onQuickRelease(listener: Release): () => void {
  releaseListeners.add(listener)
  return () => releaseListeners.delete(listener)
}
