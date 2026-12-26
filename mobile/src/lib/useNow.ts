import { useEffect, useState } from 'react'
import { AppState } from 'react-native'

/**
 * The current time, refreshed every `intervalMs` and as soon as the app is back in front - timers
 * sleep in the background (render code must not read the clock itself).
 */
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const update = () => setNow(new Date())
    const id = setInterval(update, intervalMs)
    const sub = AppState.addEventListener('change', (state) => state === 'active' && update())
    return () => {
      clearInterval(id)
      sub.remove()
    }
  }, [intervalMs])
  return now
}
