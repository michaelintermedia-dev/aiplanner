import { t } from '@shared/i18n'
import { DOCUMENT_ACCEPT, formatSize, isImageName, mediaProblem, photoName, splitMedia } from '@shared/media'
import type { Attachment, ItemType } from '@shared/types'
import { useEffect, useRef, useState, type ComponentProps } from 'react'
import {
  IoArrowUndoOutline,
  IoAttachOutline,
  IoCameraOutline,
  IoChevronBack,
  IoChevronForward,
  IoCheckmarkCircle,
  IoClose,
  IoEllipseOutline,
  IoShareSocialOutline,
  IoDocumentTextOutline,
  IoImageOutline,
  IoImagesOutline,
  IoInformationCircle,
  IoInformationCircleOutline,
} from 'react-icons/io5'
import { ZoomView } from './ZoomView'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router'
import { api } from '../api/endpoints'
import { saveBlob, shrinkImage, useAttachments, usePictureUrl, type PendingMedia, shareAttachment, shareAttachments } from '../lib/media'
import { useIsPhone } from '../lib/useIsPhone'
import { useLongPress } from '../lib/useLongPress'

/** A stored picture (fetched once per session). */
function StoredImage({ id, alt }: { id: string; alt: string }) {
  const { url, failed } = usePictureUrl(id)
  if (failed) return <span className="media-missing">{t('media.loadFailed')}</span>
  return url ? <img src={url} alt={alt} /> : <span className="media-loading" />
}

/** A button that also takes a long press (touch), like a feed row. */
function PressButton({ onLongPress, ...props }: ComponentProps<'button'> & { onLongPress?: () => void }) {
  return <button type="button" {...props} {...useLongPress(onLongPress)} />
}

/**
 * Selecting is a step in the browser's history, so Back (the browser's, the phone's, the header
 * arrow) ends it first and only then leaves the item (2026-12-26). `picked`: null = not selecting.
 */
function useMediaSelection() {
  const location = useLocation()
  const navigate = useNavigate()
  // This page's own mark: after a reload or Edit it's not selecting any more.
  const [mark] = useState(() => crypto.randomUUID())
  const [ids, setIds] = useState<string[]>([])
  const selecting = (location.state as { selectMedia?: string } | null)?.selectMedia === mark
  // Still in there? (Sharing can finish after Back; going back twice would leave the item.)
  const live = useRef(false)
  useEffect(() => {
    live.current = selecting
  }, [selecting])
  const start = (first: string[]) => {
    setIds(first)
    navigate(location.pathname + location.search, { state: { ...(location.state as object | null), selectMedia: mark } })
  }
  const stop = () => {
    if (!live.current) return
    live.current = false
    navigate(-1)
  }
  useEffect(() => {
    if (!selecting) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && stop()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  // Unticking the last one ends it too.
  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
    if (next.length) setIds(next)
    else stop()
  }
  return { picked: selecting ? ids : null, start, stop, toggle }
}

/**
 * The item's photos and documents, on its page (nothing when it has none). Select (2 or more)
 * picks several to share at once (user's request, 2026-11-09; same as the app); a long press on
 * one starts selecting with it (2026-12-26).
 */
export function ItemMedia({ itemType, id }: { itemType: ItemType; id: string }) {
  const { data } = useAttachments(itemType, id)
  const [open, setOpen] = useState<number | null>(null)
  const { picked, start, stop, toggle } = useMediaSelection()
  const [sharing, setSharing] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!data?.length) return null
  const { images, files } = splitMedia(data)
  const begin = (first: string[]) => {
    setFailed(false)
    start(first)
  }
  // Always set while there's something to select: it also keeps the browser's own long-press menu away.
  const longPress = (aid: string) => (data.length < 2 ? undefined : () => (picked ? toggle(aid) : begin([aid])))
  const share = async () => {
    if (!picked?.length) return
    setSharing(true)
    setFailed(false)
    try {
      await shareAttachments(data.filter((a) => picked.includes(a.id)))
      stop()
    } catch {
      setFailed(true) // stay in Select, to try again
    } finally {
      setSharing(false)
    }
  }

  return (
    <section className={`card media${picked ? ' selecting' : ''}`} aria-label={t('media.title')}>
      <div className="media-head">
        <h2 className="source-heading">
          <IoImagesOutline aria-hidden /> {t('media.title')}
        </h2>
        {data.length > 1 && !picked && (
          <button type="button" className="link" onClick={() => begin([])}>
            {t('select.start')}
          </button>
        )}
      </div>
      {images.length > 0 && (
        <div className="media-grid">
          {images.map((a, i) => {
            const on = picked?.includes(a.id) ?? false
            return (
              <PressButton
                key={a.id}
                className={`media-thumb${on ? ' picked' : ''}`}
                onLongPress={longPress(a.id)}
                onClick={() => (picked ? toggle(a.id) : setOpen(i))}
                aria-pressed={picked ? on : undefined}
                aria-label={picked ? t('select.item', { title: a.fileName }) : t('media.open', { name: a.fileName })}
                title={a.description ?? undefined}>
                <StoredImage id={a.id} alt={a.description ?? a.fileName} />
                {picked && <span className="media-check">{on ? <IoCheckmarkCircle aria-hidden /> : <IoEllipseOutline aria-hidden />}</span>}
              </PressButton>
            )
          })}
        </div>
      )}
      {files.length > 0 && <FileList files={files} picked={picked ?? undefined} onPick={toggle} longPress={longPress} />}
      {picked && (
        <div className="media-select-bar" role="toolbar" aria-label={t('select.bar')}>
          <span>{t('select.count', { count: picked.length })}</span>
          <button type="button" className="link" onClick={stop}>
            {t('common.cancel')}
          </button>
          <button type="button" className="primary" disabled={!picked.length || sharing} onClick={() => void share()}>
            <IoShareSocialOutline aria-hidden /> {t('media.share')}
          </button>
        </div>
      )}
      {picked && failed && (
        <p className="error" role="alert">
          {t('common.error')}
        </p>
      )}
      {open !== null && <Lightbox images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </section>
  )
}

function FileList({
  files,
  removed,
  onToggle,
  picked,
  onPick,
  longPress,
}: {
  files: Attachment[]
  removed?: string[]
  onToggle?: (id: string) => void
  /** Selecting (to share several): a click picks the file instead of downloading it. */
  picked?: string[]
  onPick?: (id: string) => void
  longPress?: (id: string) => (() => void) | undefined
}) {
  const [error, setError] = useState<string | null>(null)
  const download = async (a: Attachment) => {
    setError(null)
    try {
      saveBlob(await api.attachments.content(a.id), a.fileName)
    } catch {
      setError(t('media.loadFailed'))
    }
  }
  return (
    <>
      <ul className="media-files">
        {files.map((a) => {
          const gone = removed?.includes(a.id)
          const on = picked?.includes(a.id) ?? false
          return (
            <li key={a.id} className={gone ? 'removed' : undefined}>
              <PressButton
                className={`media-file${on ? ' picked' : ''}`}
                onLongPress={longPress?.(a.id)}
                onClick={() => (picked && onPick ? onPick(a.id) : void download(a))}
                aria-pressed={picked ? on : undefined}
                disabled={gone}>
                {picked ? on ? <IoCheckmarkCircle aria-hidden /> : <IoEllipseOutline aria-hidden /> : <IoDocumentTextOutline aria-hidden />}
                <span className="media-file-name">
                  {a.fileName}
                  {a.description && <span className="media-description">{a.description}</span>}
                </span>
                <span className="muted small">{gone ? t('media.willBeRemoved') : formatSize(a.sizeBytes)}</span>
              </PressButton>
              {onToggle && <RemoveToggle removed={!!gone} onClick={() => onToggle(a.id)} />}
            </li>
          )
        })}
      </ul>
      {error && <p className="error">{error}</p>}
    </>
  )
}

function RemoveToggle({ removed, onClick }: { removed: boolean; onClick: () => void }) {
  return (
    <button type="button" className="media-remove" onClick={onClick} aria-label={removed ? t('common.undo') : t('media.remove')} title={removed ? t('common.undo') : t('media.remove')}>
      {removed ? <IoArrowUndoOutline aria-hidden /> : <IoClose aria-hidden />}
    </button>
  )
}

/**
 * One picture full screen; arrows (and ← →) step through them, Esc closes.
 * Wheel / pinch / double-click to zoom (ZoomView); a click hides or shows the
 * controls; the description only when asked for (the i button) - it used to
 * cover the picture (2026-10-27).
 */
function Lightbox({ images, index, onIndex, onClose }: { images: Attachment[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const [chrome, setChrome] = useState(true)
  const [info, setInfo] = useState(false)
  const [, setZoomed] = useState(false)
  const step = (by: number) => onIndex((index + by + images.length) % images.length)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      // In right-to-left languages "next" is to the left.
      const rtl = document.documentElement.dir === 'rtl'
      if (e.key === 'ArrowRight') step(rtl ? -1 : 1)
      if (e.key === 'ArrowLeft') step(rtl ? 1 : -1)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const a = images[index]
  return (
    // On <body>: inside the item page's frosted panel (backdrop-filter) "position: fixed" would be that panel, not the screen.
    createPortal(<div className={`lightbox${chrome ? '' : ' bare'}`} role="dialog" aria-modal="true" aria-label={a.fileName}>
      <ZoomView resetKey={a.id} onZoomChange={setZoomed} onTap={() => setChrome((c) => !c)}>
        <div className="lightbox-image">
          <StoredImage id={a.id} alt={a.description ?? a.fileName} />
        </div>
      </ZoomView>
      {info && a.description && <p className="lightbox-caption">{a.description}</p>}
      <button type="button" className="lightbox-close" onClick={onClose} aria-label={t('media.close')}>
        <IoClose aria-hidden />
      </button>
      <button type="button" className="lightbox-share" onClick={() => void shareAttachment(a)} aria-label={t('media.share')} title={t('media.share')}>
        <IoShareSocialOutline aria-hidden />
      </button>
      {a.description && (
        <button
          type="button"
          className={`lightbox-info${info ? ' on' : ''}`}
          onClick={() => setInfo((i) => !i)}
          aria-expanded={info}
          aria-label={t('media.description')}
          title={t('media.description')}>
          {info ? <IoInformationCircle aria-hidden /> : <IoInformationCircleOutline aria-hidden />}
        </button>
      )}
      {images.length > 1 && (
        <>
          <button type="button" className="lightbox-prev" onClick={(e) => (e.stopPropagation(), step(-1))} aria-label="‹">
            <IoChevronBack className="flip-rtl" aria-hidden />
          </button>
          <button type="button" className="lightbox-next" onClick={(e) => (e.stopPropagation(), step(1))} aria-label="›">
            <IoChevronForward className="flip-rtl" aria-hidden />
          </button>
          <span className="lightbox-count">
            {index + 1} / {images.length}
          </span>
        </>
      )}
    </div>,
    document.body,
    )
  )
}

/**
 * The Edit page's media part: what the item has (each can be marked for
 * removal), what was just picked (uploaded on Save), and the add buttons -
 * on a phone also "Take photo" (the browser opens the camera). Without an
 * item (the capture bar's drawer) only what's picked, added once it's saved.
 */
export function MediaEditor({
  itemType,
  id,
  pending,
  onPending,
  removed = [],
  onRemoved = () => {},
}: {
  itemType?: ItemType
  id?: string
  pending: PendingMedia[]
  onPending: (update: (p: PendingMedia[]) => PendingMedia[]) => void
  removed?: string[]
  onRemoved?: (ids: string[]) => void
}) {
  const phone = useIsPhone()
  const { data = [] } = useAttachments(itemType, id)
  const [problems, setProblems] = useState<string[]>([])
  const camera = useRef<HTMLInputElement>(null)
  const images = useRef<HTMLInputElement>(null)
  const documents = useRef<HTMLInputElement>(null)
  const { images: storedImages, files: storedFiles } = splitMedia(data)
  const toggle = (attachmentId: string) =>
    onRemoved(removed.includes(attachmentId) ? removed.filter((r) => r !== attachmentId) : [...removed, attachmentId])

  const add = async (list: FileList | null, fromCamera = false) => {
    if (!list?.length) return
    setProblems([])
    const found: string[] = []
    const added: PendingMedia[] = []
    for (const original of Array.from(list)) {
      // Read now: a picked file can come back empty once the picker is cleared
      // (or the file changes on disk) before Save. The camera names every
      // photo "image.jpg": give it a date instead.
      const named = new File([await original.arrayBuffer()], fromCamera ? photoName() : original.name, { type: original.type })
      const file = isImageName(named.name) ? await shrinkImage(named) : named
      const problem = mediaProblem(file.name, file.size)
      if (problem) {
        found.push(problem)
        continue
      }
      added.push({ key: crypto.randomUUID(), file, preview: isImageName(file.name) ? URL.createObjectURL(file) : undefined })
    }
    if (found.length) setProblems((p) => [...p, ...found])
    if (added.length) onPending((p) => [...p, ...added])
  }

  const unpick = (key: string) =>
    onPending((p) => {
      const gone = p.find((x) => x.key === key)
      if (gone?.preview) URL.revokeObjectURL(gone.preview)
      return p.filter((x) => x.key !== key)
    })

  const pendingImages = pending.filter((p) => p.preview)
  const pendingFiles = pending.filter((p) => !p.preview)

  return (
    <section className="edit-media" aria-label={t('media.title')}>
      <h4>
        <IoImagesOutline aria-hidden /> {t('media.title')}
      </h4>
      {(storedImages.length > 0 || pendingImages.length > 0) && (
        <div className="media-grid">
          {storedImages.map((a) => {
            const gone = removed.includes(a.id)
            return (
              <div key={a.id} className={`media-thumb${gone ? ' removed' : ''}`} title={gone ? t('media.willBeRemoved') : a.fileName}>
                <StoredImage id={a.id} alt={a.fileName} />
                <RemoveToggle removed={gone} onClick={() => toggle(a.id)} />
              </div>
            )
          })}
          {pendingImages.map((p) => (
            <div key={p.key} className="media-thumb pending" title={t('media.pending')}>
              <img src={p.preview} alt={p.file.name} />
              <RemoveToggle removed={false} onClick={() => unpick(p.key)} />
            </div>
          ))}
        </div>
      )}
      {storedFiles.length > 0 && <FileList files={storedFiles} removed={removed} onToggle={toggle} />}
      {pendingFiles.length > 0 && (
        <ul className="media-files">
          {pendingFiles.map((p) => (
            <li key={p.key} className="pending">
              <span className="media-file">
                <IoDocumentTextOutline aria-hidden />
                <span className="media-file-name">{p.file.name}</span>
                <span className="muted small">{t('media.pending')}</span>
              </span>
              <RemoveToggle removed={false} onClick={() => unpick(p.key)} />
            </li>
          ))}
        </ul>
      )}
      {problems.map((p) => (
        <p key={p} className="error">
          {p}
        </p>
      ))}
      <div className="media-add">
        {phone && (
          <button type="button" className="chip-button" onClick={() => camera.current?.click()}>
            <IoCameraOutline aria-hidden /> {t('media.takePhoto')}
          </button>
        )}
        <button type="button" className="chip-button" onClick={() => images.current?.click()}>
          <IoImageOutline aria-hidden /> {t('media.addImage')}
        </button>
        <button type="button" className="chip-button" onClick={() => documents.current?.click()}>
          <IoAttachOutline aria-hidden /> {t('media.addFile')}
        </button>
      </div>
      {/* The pickers themselves stay hidden; value is cleared so the same file can be picked again. */}
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void add(e.target.files, true).finally(() => (e.target.value = ''))} />
      <input ref={images} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={(e) => void add(e.target.files).finally(() => (e.target.value = ''))} />
      <input ref={documents} type="file" accept={DOCUMENT_ACCEPT} multiple hidden onChange={(e) => void add(e.target.files).finally(() => (e.target.value = ''))} />
    </section>
  )
}
