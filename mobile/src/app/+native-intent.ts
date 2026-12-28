import { isRecordLink, openRecordLink } from '@/lib/recordLink'

/**
 * Links from outside, before the router sees them. The widget's aiplanner://record
 * is not a screen: it starts recording over whatever is open (the feed when the app
 * was closed). It used to be an empty screen that redirected to the feed - when the
 * redirect didn't happen only the wallpaper was left (user's report, 2026-12-29).
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    if (!isRecordLink(path)) return path
    openRecordLink(path)
    return initial ? '/' : null // null = stay on the current screen
  } catch {
    return initial ? '/' : null
  }
}
