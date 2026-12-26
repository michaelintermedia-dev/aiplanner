import { useEffect, useState } from 'react'

/**
 * The current time, refreshed every `intervalMs` and as soon as the page is shown again - timers
 * sleep in the background (render code must not read the clock itself).
 */
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const update = () => setNow(new Date())
    const id = setInterval(update, intervalMs)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', update)
    }
  }, [intervalMs])
  return now
}
