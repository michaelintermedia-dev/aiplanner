import { t } from '@shared/i18n'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { IoClose, IoMic, IoPencil } from 'react-icons/io5'
import { Link, useLocation, useSearchParams } from 'react-router'
import type { SavedNotice } from '@shared/captureDraft'
import { itemPath } from '../lib/itemPath'
import { isTabPage } from '../lib/tabs'
import { releaseQuickRecording } from '../lib/quickRelease'
import { itemsApi } from '../api/endpoints'
import { useIsPhone } from '../lib/useIsPhone'
import { CaptureBar } from './CaptureBar'

/** The bubble's size and its distance from the screen edge. */
const FAB = 56
const EDGE = 12
/** The bottom navigation (Feed · Today · Calendar · Settings). */
const TAB_BAR = 57
const GAP = 12
const POSITION_KEY = 'dock-bubble'
/** How long "Saved as ..." stays up after the dock folds away. */
const NOTICE_MS = 5000

/** An item's page has its own mic next to Edit: the dock steps aside there. */
const isItemPage = (path: string) => /^\/(tasks|appointments|notes)\/[^/]+/.test(path)

/**
 * Phone-width web: the new-entry controls float over every page, like the
 * mobile app's CaptureDock (keep the two the same). Starts folded; the X or a
 * touch anywhere behind it collapses it into a round mic you can drag anywhere
 * (it snaps to the nearest side); a tap opens it again, growing out of the
 * button. It never collapses or hides while recording, sending or reviewing,
 * and it stays mounted, so a recording keeps going while you move around and
 * typed text survives. It steps aside on an item's page (that page has its own
 * mic) and lifts above the on-screen keyboard. Desktop keeps the inline bar.
 */
export function CaptureDock() {
  const [, setParams] = useSearchParams()
  const queryClient = useQueryClient()
  const isPhone = useIsPhone()
  const { pathname } = useLocation()
  // Starts folded into the bubble (user's call, 2026-10-08); a tap or Quick recording opens it.
  const [open, setOpen] = useState(false)
  const [engaged, setEngaged] = useState(false)
  const keyboard = useKeyboardHeight()
  const panel = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const [bubble, setBubble] = useState(loadBubble)
  // How far the toolbar's centre is from the bubble's, measured when it collapses.
  const [shift, setShift] = useState({ x: 0, y: 0 })

  // Moving the toolbar up and down by its handle, and swiping it down to fold it
  // away like a video mini-player - same as the app. `lift`: where it rests
  // (0 = its normal place, negative = higher up); `pull`: the drag in progress.
  const [lift, setLift] = useState(0)
  const [pull, setPull] = useState<number | null>(null)

  const hidden = isItemPage(pathname) && !engaged
  const bottom = GAP + Math.max(keyboard, isTabPage(pathname) ? TAB_BAR : 0)

  const collapse = useCallback(() => {
    if (!open || engaged) return
    const box = panel.current?.getBoundingClientRect()
    if (box) setShift({ x: bubble.x + FAB / 2 - (box.left + box.width / 2), y: bubble.y + FAB / 2 - (box.top + box.height / 2) })
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    setOpen(false)
  }, [open, engaged, bubble])

  // A capture is done (saved or cancelled): fold into the bubble once the bar is
  // idle again, and say what it was saved as for a moment (with Open). Same as the app.
  const [notice, setNotice] = useState<SavedNotice | null>(null)
  const foldWhenIdle = useRef(false)
  const finished = useCallback((saved: SavedNotice | null) => {
    foldWhenIdle.current = true
    setNotice(saved)
  }, [])
  useEffect(() => {
    if (engaged || !foldWhenIdle.current) return
    foldWhenIdle.current = false
    queueMicrotask(collapse)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the bar becomes idle
  }, [engaged])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  // Something started in the bar while folded (Quick recording, ?record=1): open up.
  useEffect(() => {
    if (engaged && !open) queueMicrotask(() => setOpen(true))
  }, [engaged, open])

  // A touch anywhere behind it collapses it (the touch still does its own thing).
  useEffect(() => {
    if (!isPhone || !open) return
    const onDown = (e: globalThis.PointerEvent) => {
      if (!dock.current?.contains(e.target as Node)) collapse()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [isPhone, open, collapse])

  if (!isPhone) return null

  // The whole toolbar drags (user's call, like YouTube's mini-player) - except the
  // text box, the mic (hold-to-talk) and form fields; it only starts once the
  // finger has moved, so taps still work. Not while recording or reviewing.
  // The drag is followed on the window, so it never loses the pointer.
  const onPanelDown = (e: PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (engaged || e.button > 0 || target.closest('textarea, input, select, audio, .mic')) return
    const id = e.pointerId
    const startY = e.clientY
    let at = startY
    let started = false
    let startedAt = 0
    const move = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== id) return
      at = ev.clientY
      if (!started) {
        if (Math.abs(at - startY) < 10) return
        started = true
        startedAt = performance.now()
      }
      ev.preventDefault()
      setPull(lift + at - startY)
    }
    const end = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== id) return
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      setPull(null)
      if (!started || ev.type === 'pointercancel') return
      // A drag isn't a tap: the button it started on gets no click.
      const swallow = (c: MouseEvent) => {
        c.stopPropagation()
        c.preventDefault()
      }
      window.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0) // only that click
      const dy = at - startY
      const speed = dy / Math.max(1, performance.now() - startedAt) // px per ms
      const y = lift + dy
      // Wherever it was moved to: a quick swipe down, or dragged below its normal place, folds it away.
      if ((speed > 0.6 && dy > 40) || y > 60) {
        collapse()
        return
      }
      const height = panel.current?.offsetHeight ?? 0
      setLift(Math.min(0, Math.max(Math.min(0, -(window.innerHeight - bottom - height - GAP)), y)))
    }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  const moved = keyboard === 0 ? (pull ?? lift) : 0

  const panelStyle: CSSProperties = open
    ? { bottom, transform: moved ? `translateY(${moved}px)` : undefined, transition: pull !== null ? 'none' : undefined }
    : { bottom, transform: `translate(${shift.x}px, ${shift.y}px) scale(0.15)`, opacity: 0, visibility: 'hidden', pointerEvents: 'none' }

  return (
    <div ref={dock} className={`dock${hidden ? ' dock-hidden' : ''}`}>
      {notice && !open && (
        <div className="dock-notice" style={{ bottom }} role="status">
          <span>{notice.message}</span>
          {notice.item && (
            <>
              <button
                type="button"
                className="link"
                onClick={() => {
                  const item = notice.item!
                  setNotice(null)
                  void itemsApi.delete([{ itemType: item.itemType, id: item.id }]).then(() => queryClient.invalidateQueries())
                }}>
                {t('common.undo')}
              </button>
              <Link to={`${itemPath(notice.item)}?edit=1`} onClick={() => setNotice(null)}>
                {t('common.edit')}
              </Link>
            </>
          )}
        </div>
      )}
      <div
        ref={panel}
        className="dock-panel"
        style={panelStyle}
        aria-hidden={!open}
        onPointerDown={onPanelDown}>
        {/* Shows it can be dragged: anywhere on it moves it up or down, a swipe down folds it away. */}
        <div className="dock-handle" aria-hidden title={t('dock.handle')}>
          <span />
        </div>
        <CaptureBar onEngagedChange={setEngaged} onFinished={finished} />
        {!engaged && (
          <button type="button" className="dock-close" onClick={collapse} aria-label={t('dock.hide')}>
            <IoClose aria-hidden />
          </button>
        )}
      </div>
      <Bubble
        at={bubble}
        shown={!open}
        onMove={(at) => {
          setBubble(at)
          try {
            localStorage.setItem(POSITION_KEY, JSON.stringify(at))
          } catch {
            // not kept
          }
        }}
        onOpen={() => {
          setOpen(true)
          // A tap: ready to type at once (the mic is next to it).
          window.setTimeout(() => panel.current?.querySelector('textarea')?.focus(), 250)
        }}
        onLongRelease={releaseQuickRecording}
        onLongPress={() =>
          // Like the home-screen icon's Quick recording (?record=1): the bar opens and the mic starts.
          setParams(
            (p) => {
              p.set('record', 'hold')
              return p
            },
            { replace: true },
          )
        }
      />
    </div>
  )
}

function loadBubble() {
  try {
    const saved = JSON.parse(localStorage.getItem(POSITION_KEY) ?? 'null') as { x: number; y: number } | null
    if (saved) return clampToScreen(saved)
  } catch {
    // default below
  }
  return { x: window.innerWidth - FAB - EDGE, y: window.innerHeight - FAB - TAB_BAR - GAP * 2 }
}

function clampToScreen({ x, y }: { x: number; y: number }) {
  return {
    x: x + FAB / 2 < window.innerWidth / 2 ? EDGE : window.innerWidth - FAB - EDGE,
    y: Math.min(Math.max(y, 64 + EDGE), window.innerHeight - FAB - EDGE),
  }
}

/** The collapsed toolbar: a mic you can drag anywhere; it snaps to the nearest side. A tap opens the toolbar. */
/** Holding the bubble this long starts recording (like Quick recording). */
const LONG_PRESS_MS = 450
/** Sliding this far from the bubble before letting go cancels the recording. */
const SLIDE_TO_CANCEL = 80

function Bubble({
  at,
  shown,
  onMove,
  onOpen,
  onLongPress,
  onLongRelease,
}: {
  at: { x: number; y: number }
  shown: boolean
  onMove: (at: { x: number; y: number }) => void
  onOpen: () => void
  /** Held without moving: start recording at once (user's request - like the widget). */
  onLongPress: () => void
  /** Let go after holding: send it - or cancel, when the finger slid away first (spec v2). */
  onLongRelease: (cancel: boolean) => void
}) {
  const drag = useRef<{ startX: number; startY: number; lastX: number; lastY: number; moved: boolean; long: boolean; timer: number } | null>(null)
  const [live, setLive] = useState<{ x: number; y: number } | null>(null)

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const d = { startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false, long: false, timer: 0 }
    d.timer = window.setTimeout(() => {
      if (d.moved) return
      d.long = true
      navigator.vibrate?.(20)
      onLongPress()
    }, LONG_PRESS_MS)
    drag.current = d
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (d) {
      d.lastX = e.clientX
      d.lastY = e.clientY
    }
    if (!d || d.long) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (Math.abs(dx) + Math.abs(dy) > 6 && !d.moved) {
      d.moved = true
      clearTimeout(d.timer)
    }
    if (d.moved) setLive({ x: at.x + dx, y: at.y + dy })
  }
  const up = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    clearTimeout(d.timer)
    if (d.long) {
      setLive(null)
      onLongRelease(Math.hypot(d.lastX - d.startX, d.lastY - d.startY) > SLIDE_TO_CANCEL)
      return
    }
    if (!d.moved || !live) {
      setLive(null)
      onOpen() // a tap, not a drag
      return
    }
    onMove(clampToScreen(live))
    setLive(null)
  }

  const pos = live ?? at
  return (
    <button
      type="button"
      className={`dock-bubble${shown ? ' shown' : ''}${live ? ' dragging' : ''}`}
      style={{ left: pos.x, top: pos.y }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        if (drag.current) clearTimeout(drag.current.timer)
        drag.current = null
        setLive(null)
      }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen())}
      tabIndex={shown ? 0 : -1}
      aria-hidden={!shown}
      aria-label={t('dock.newEntry')}
      title={t('dock.dragHint')}>
      {/* Speak or write (user's call, 2026-10-13 - a mic alone said "voice only"). */}
      <span className="dock-glyph" aria-hidden>
        <IoMic className="dock-glyph-mic" />
        <IoPencil className="dock-glyph-pen" />
      </span>
    </button>
  )
}

/** How much of the page the on-screen keyboard covers (0 when it's down). */
function useKeyboardHeight() {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => setHeight(Math.max(0, window.innerHeight - vv.height - vv.offsetTop))
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])
  return height
}
