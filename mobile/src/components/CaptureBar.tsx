import Ionicons from '@expo/vector-icons/Ionicons'
import { KEEP_TALKING_MS, savedNotice, type SavedNotice } from '@shared/captureDraft'
import type { AppendTarget, Capture, ItemType } from '@shared/types'
import { router } from 'expo-router'
import { File } from 'expo-file-system'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { capturesApi, itemsApi, settingsApi } from '@/api/endpoints'
import { onQuickRelease, takeQuickRecording, type QuickRequest } from '@/lib/quickRecord'
import { useAuth } from '@/auth/useAuth'
import { itemPath } from '@/lib/itemPath'
import { takeShared, type SharedContent } from '@/lib/sharedIn'
import { applyMedia, attachmentsKey, type PendingMedia } from '@/lib/media'
import { useSegmentRecorder } from '@/lib/useSegmentRecorder'
import { usePendingReview } from '@/lib/usePendingReview'
import { useColors } from '@/theme'
import { CaptureReview } from './CaptureReview'
import { EntryReview, entryProposal } from './EntryReview'
import { MediaEditor } from './ItemMedia'
import { LevelMeter } from './LevelMeter'
import { MicButton } from './MicButton'
import { SegmentPlayer } from './SegmentPlayer'
import { Button } from './ui'
import { t } from '@shared/i18n'


/** How long "Saved as ..." stays in the bar. */
const SAVED_MESSAGE_MS = 6000

type Busy = null | 'transcribing' | 'understanding'

const formatDuration = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** Adding to an existing capture from an item's screen ("continue talking"). */
export interface ContinueFrom {
  /** Or a function that gets it when first needed (an item made by hand gets one then). */
  captureId: string | (() => Promise<string>)
  /** The saved item it adds to; none in a new entry's review (see EntryReview). */
  target?: AppendTarget
  onClose?: () => void
  /** The item's Edit form: it takes the AI's answer itself (fills its fields) - no review here. */
  onResult?: (capture: Capture) => void
  /** Each new value starts recording (the floating mic tapped on the item's page). */
  talkSignal?: number
  /** The Edit form's current state (the AI's item shape), read when the words are sent: the AI works on that. */
  itemState?: () => string
  /** Saving changed the item's type, so it has a new id: show that one. */
  onMoved?: (item: { itemType: ItemType; itemId: string }) => void
}

/** The form for a continue request, naming the item continued from. */
const captureIdOf = async ({ captureId }: ContinueFrom) => (typeof captureId === 'string' ? captureId : captureId())

function continueForm({ target, onResult, itemState }: ContinueFrom) {
  const form = new FormData()
  // The Edit form collects several additions before Save: keep the earlier ones pending.
  if (onResult) form.append('keepEarlier', 'true')
  if (itemState) form.append('itemState', itemState())
  // No target: the review of a new entry (the AI works on the form, nothing is saved yet).
  if (target) {
    form.append('itemType', target.itemType)
    form.append('itemId', target.itemId)
  }
  return form
}

/**
 * Quick capture (spec sections 14-15): type, or talk with the big mic; the AI
 * proposes items; the user reviews them. Nothing is saved until Save.
 * With `continueFrom` the same bar adds to an existing capture instead.
 */
export function CaptureBar({
  continueFrom,
  onEngagedChange,
  quick,
  onFinished,
  shared,
  focusSignal,
}: {
  /** Bumped when the bubble is tapped open: the text box takes the focus (keyboard up). */
  focusSignal?: number
  /** Something shared from another app (lib/sharedIn): filled in and saved as soon as the bar is free. */
  shared?: SharedContent | null
  /** A capture is done - saved (what it became) or cancelled (null): the dock folds into its bubble. */
  onFinished?: (saved: SavedNotice | null) => void
  continueFrom?: ContinueFrom
  /** Starts recording: "Quick recording" from the home-screen widget, or holding the bubble. */
  quick?: QuickRequest | null
  /** True while recording, processing or reviewing - the dock mustn't hide it then. */
  onEngagedChange?: (engaged: boolean) => void
} = {}) {
  const c = useColors()
  const recorder = useSegmentRecorder()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)
  const [capture, setCapture] = useState<Capture | null>(null)
  // A review left unfinished earlier (not when adding to an item - that has its own review).
  const pending = usePendingReview(!continueFrom && capture === null)
  // Resumed from the banner: an unsaved "Add more" review of a saved item.
  const [resumedTarget, setResumedTarget] = useState<AppendTarget | undefined>()
  // Reviewing the words an "Add more" wasn't about, captured as a new entry.
  const [followUp, setFollowUp] = useState(false)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  // "Save right away": what it was saved as, to open it.
  const [savedLink, setSavedLink] = useState<string | null>(null)
  const [savedRef, setSavedRef] = useState<{ itemType: ItemType; id: string } | null>(null)

  // "Saved as ..." is news for a moment, not a label: it goes after a few seconds or once something new is typed.
  useEffect(() => {
    if (!savedMessage) return
    const timer = setTimeout(() => {
      setSavedMessage(null)
      setSavedLink(null)
    }, SAVED_MESSAGE_MS)
    return () => clearTimeout(timer)
  }, [savedMessage])
  // Typing something new: the old "Saved as ..." is gone.
  const typed = (value: string) => {
    setText(value)
    if (value) setSavedMessage(null)
  }
  const [silent, setSilent] = useState(false)
  // Photos and files for a new entry (the drawer under the paperclip): added to it once it's saved.
  const [media, setMedia] = useState<PendingMedia[]>([])
  const [drawer, setDrawer] = useState(false)

  const engaged = recorder.state !== 'idle' || busy !== null || capture !== null
  useEffect(() => onEngagedChange?.(engaged), [engaged, onEngagedChange])

  // Stop at the 10-minute cap (uploads are limited in size).
  useEffect(() => {
    if (recorder.state === 'recording' && recorder.atLimit) void recorder.pause()
  }, [recorder])

  const queryClient = useQueryClient()
  const { zone } = useAuth()
  const input = useRef<TextInput>(null)
  useEffect(() => {
    if (focusSignal) setTimeout(() => input.current?.focus(), 250)
  }, [focusSignal])

  // Photos/documents go to OpenAI only with the user's OK - asked once, then it's a setting.
  const recordingSettings = useQuery({ queryKey: ['settings', 'recordings'], queryFn: settingsApi.recordings, enabled: !continueFrom })
  const aiReadsMedia = recordingSettings.data?.aiReadsMedia
  const [asking, setAsking] = useState<(() => void) | null>(null)
  const withConsent = (go: () => void) => {
    if (!continueFrom && media.length > 0 && recordingSettings.data && aiReadsMedia == null) setAsking(() => go)
    else go()
  }
  const answer = async (agree: boolean) => {
    const go = asking
    setAsking(null)
    try {
      const saved = await settingsApi.updateRecordings({ ...recordingSettings.data!, aiReadsMedia: agree })
      queryClient.setQueryData(['settings', 'recordings'], saved)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
      return
    }
    // Declined with only a photo: there's nothing for the AI to go on.
    if (!agree && !text.trim() && recorder.state === 'idle') setError(t('capture.mediaNeedsWords'))
    else go?.()
  }

  /** Saved: the picked photos and files go to (the first) saved item. A cancelled review keeps them here. */
  const finish = (saved: SavedNotice | null) => {
    if (saved?.first && media.length > 0) {
      const target = saved.first
      const files = media
      saved = { ...saved, message: `${saved.message} ${t('capture.withMedia', { count: files.length })}` }
      setMedia([])
      setDrawer(false)
      void applyMedia(target, files, [], { removed: () => {}, uploaded: () => {} })
        .catch((err) => setError(err instanceof Error ? err.message : t('common.error')))
        .finally(() => void queryClient.invalidateQueries({ queryKey: attachmentsKey(target.itemType, target.id) }))
    }
    return saved
  }

  /** Runs a capture request; returns whether it succeeded. */
  const run = async (phase: Exclude<Busy, null>, work: () => Promise<Capture>) => {
    setBusy(phase)
    setError(null)
    setSavedMessage(null)
    setSavedLink(null)
    try {
      const result = await work()
      if (continueFrom?.onResult) continueFrom.onResult(result)
      else if (result.autoSaved) {
        // Saved already (Settings - Save right away): say what it became, no review.
        const notice = finish(savedNotice(result, 1, zone))!
        const item = notice.item
        setSavedMessage(notice.message)
        onFinished?.(notice)
        setSavedLink(item && itemPath(item))
        setSavedRef(item ? { itemType: item.itemType, id: item.id } : null)
        void queryClient.invalidateQueries()
      } else setCapture(result)
      setText('')
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'))
      return false
    } finally {
      setBusy(null)
      // A new capture is pending until saved: the "Unsaved review" banner must know it at once.
      void queryClient.invalidateQueries({ queryKey: ['captures'] })
    }
  }

  // Save (the smart button) or Review: saveNow=false always shows the review.
  const submitText = (saveNow = true) => {
    // A new entry can be just a photo or document: the AI reads it and makes the title.
    if (!text.trim() && !(media.length > 0 && !continueFrom && aiReadsMedia !== false)) return
    withConsent(() => sendText(saveNow))
  }

  const sendText = (saveNow: boolean) => {
    void run('understanding', async () => {
      if (!continueFrom && media.length > 0) {
        const form = new FormData()
        form.append('text', text.trim())
        if (saveNow) form.append('saveNow', 'true')
        for (const m of media) form.append('media', new File(m.uri), m.name)
        return capturesApi.textWithMedia(form)
      }
      if (!continueFrom) return capturesApi.text(text.trim(), saveNow)
      const form = continueForm(continueFrom)
      form.append('text', text.trim())
      return capturesApi.continue(await captureIdOf(continueFrom), form)
    })
  }

  const send = async (saveNow = true) => {
    const segments = await recorder.finish()
    if (segments.length === 0) {
      setError(t('mic.error.nothing'))
      return
    }
    const sent = await run('transcribing', async () => {
      const form = continueFrom ? continueForm(continueFrom) : new FormData()
      // Expo's fetch (the global fetch since SDK 52) doesn't accept React
      // Native's { uri, name, type } parts; an expo-file-system File is a Blob.
      segments.forEach((s, i) => form.append('audio', new File(s.uri), `part-${i + 1}.m4a`))
      if (!continueFrom && saveNow) form.append('saveNow', 'true')
      // Photos/documents said about ("add this to my calendar"): the AI reads them with the words.
      if (!continueFrom) for (const m of media) form.append('media', new File(m.uri), m.name)
      return continueFrom ? capturesApi.continue(await captureIdOf(continueFrom), form) : capturesApi.voice(form)
    })
    // On failure the recording stays (paused) so the user can retry Send.
    if (sent) recorder.clear()
  }

  const onMicError = (err: unknown) => setError(err instanceof Error ? err.message : t('mic.error.couldNotUse'))

  const startRecording = async () => {
    setError(null)
    setSavedMessage(null)
    setSilent(false)
    await recorder.record()
  }

  // The floating mic tapped on the item's page, or Quick recording: start (or go on) recording here.
  const talkSignal = continueFrom?.talkSignal ?? quick?.id ?? 0
  useEffect(() => {
    // Taken even when the bar is busy: a request never waits around to start the mic later.
    if (!continueFrom && quick && !takeQuickRecording(quick)) return
    if (!talkSignal || recorder.state === 'recording' || busy !== null) return
    if (!continueFrom && quick?.held) {
      // Started by holding the bubble: letting go saves it (after a moment to keep talking).
      setHeld(true)
      setQuickSession(true)
    }
    queueMicrotask(() => startRecording().catch(onMicError))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the signal changes
  }, [talkSignal])

  // Holding the bubble (spec v2): slide away first = cancel, a blip is dropped; let go = pause, and
  // after KEEP_TALKING_MS (a ring draining round the mic) it's saved - unless the mic is pressed
  // again to keep talking: the same recording goes on, and the next pause waits again
  // (user's request, 2026-10-31).
  const [held, setHeld] = useState(false)
  const [quickSession, setQuickSession] = useState(false)
  const [waitKey, setWaitKey] = useState(0)
  useEffect(
    () =>
      onQuickRelease((cancel) => {
        if (!held) return
        setHeld(false)
        if (cancel || (recorder.seconds < 1 && recorder.segments.length === 0)) {
          setQuickSession(false)
          void recorder.discard()
        } else if (recorder.state === 'recording') void recorder.pause()
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the latest recorder state on each release
    [held, recorder.seconds, recorder.segments.length, recorder.state],
  )
  const waiting = quickSession && !held && busy === null && recorder.state === 'paused'
  useEffect(() => {
    if (!waiting) return
    setWaitKey((k) => k + 1)
    const timer = setTimeout(() => {
      setQuickSession(false)
      withConsent(() => void send(true))
    }, KEEP_TALKING_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restarts on every pause of the session
  }, [waiting])
  // Sent or discarded: the session is over.
  useEffect(() => {
    if (quickSession && !held && recorder.state === 'idle' && busy === null) setQuickSession(false)
  }, [quickSession, held, recorder.state, busy])

  // Shared from another app (user's request, 2026-10-12): its words and files go in
  // and it's saved like a tap on Save - the review opens only if something's unclear.
  const [sendShared, setSendShared] = useState(0)
  useEffect(() => {
    if (!shared || continueFrom || busy !== null || recorder.state !== 'idle' || capture) return
    takeShared(shared.id)
    setSavedMessage(null)
    setText(shared.text)
    if (shared.files.length > 0) setMedia((m) => [...m, ...shared.files])
    setSendShared(shared.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new share, or the bar became free
  }, [shared?.id, busy, recorder.state, capture])
  useEffect(() => {
    if (!sendShared) return
    setSendShared(0)
    submitText(true) // this render has the shared words and files
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per share
  }, [sendShared])

  // A new entry: its review is the full Edit form (user's call, 2026-10-09).
  if (capture && !continueFrom && !resumedTarget && entryProposal(capture)) {
    return (
      <EntryReview
        capture={capture}
        media={media}
        onMedia={setMedia}
        onDone={(saved, followUpWords) => {
          setCapture(null)
          if (followUpWords) {
            // Other words said while changing it: their own review comes next.
            setFollowUp(true)
            void run('understanding', () => capturesApi.text(followUpWords)).then(() => setFollowUp(false))
          }
          saved = finish(saved)
          setSavedMessage(saved?.message ?? null)
          setSavedLink(saved?.item ? itemPath(saved.item) : null)
          setSavedRef(saved?.item ? { itemType: saved.item.itemType, id: saved.item.id } : null)
          onFinished?.(saved)
        }}
      />
    )
  }

  if (capture) {
    return (
      <>
      {!continueFrom && media.length > 0 && (
        <View style={styles.mediaNote}>
          <Ionicons name="attach-outline" size={18} color={c.muted} />
          <Text style={{ color: c.muted, flex: 1 }}>{t('capture.mediaNote', { count: media.length })}</Text>
        </View>
      )}
      <CaptureReview
        capture={capture}
        appendTarget={followUp ? undefined : (continueFrom?.target ?? resumedTarget)}
        onMoved={followUp ? undefined : continueFrom?.onMoved}
        onDone={(saved, followUpWords) => {
          setCapture(null)
          setResumedTarget(undefined)
          if (followUpWords) {
            // "Also call mom tonight" said while adding to an item: its own review comes next.
            setFollowUp(true)
            void run('understanding', () => capturesApi.text(followUpWords)).then((ok) => {
              if (!ok) setFollowUp(false)
              setSavedMessage(saved?.message ?? null)
            })
            return
          }
          setFollowUp(false)
          if (continueFrom) continueFrom.onClose?.()
          else {
            saved = finish(saved)
            setSavedMessage(saved?.message ?? null)
            setSavedLink(saved?.item ? itemPath(saved.item) : null)
          setSavedRef(saved?.item ? { itemType: saved.item.itemType, id: saved.item.id } : null)
            // Saved or cancelled: this capture is done (the dock folds away).
            onFinished?.(saved)
          }
        }}
      />
      </>
    )
  }

  const hasAudio = recorder.state !== 'idle'

  return (
    // Inside a form or review (adding to it): an outline, not a second card on top of it.
    <View style={[styles.card, { backgroundColor: continueFrom ? 'transparent' : c.surface, borderColor: hasAudio ? c.accent : c.border }]}>
      {pending.capture && !hasAudio && busy === null && (
        // A review left unfinished earlier: never silently lost.
        <View style={[styles.pending, { borderColor: c.warn }]} accessibilityRole="alert">
          <Text style={{ color: c.text, flex: 1 }}>
            {pending.appendTarget
              ? t('review.pendingAddition', { title: pending.appendTarget.title })
              : t('review.pending', { title: pending.capture.title })}
          </Text>
          {pending.resumable && (
            <Button
              title={t('review.resume')}
              variant="link"
              onPress={() => {
                setResumedTarget(pending.appendTarget)
                setCapture(pending.capture)
              }}
            />
          )}
          <Button title={t('capture.discard')} variant="danger" disabled={pending.discard.isPending} onPress={() => pending.discard.mutate(pending.capture!)} />
          {pending.others > 0 && (
            <Button
              title={t('review.discardAll', { count: pending.others + 1 })}
              variant="danger"
              disabled={pending.discardAll.isPending}
              onPress={() => pending.discardAll.mutate(undefined)}
            />
          )}
        </View>
      )}
      {hasAudio ? (
        <View style={styles.recording}>
          <View style={styles.recordingRow}>
            <View style={[styles.dot, { backgroundColor: c.danger, opacity: recorder.state === 'recording' ? 1 : 0.35 }]} />
            <Text style={[styles.time, { color: c.text }]}>{formatDuration(recorder.seconds)}</Text>
            <LevelMeter metering={recorder.metering} active={recorder.state === 'recording'} onSilenceChange={setSilent} />
          </View>
          <Text style={{ color: c.muted }} accessibilityLiveRegion="polite">
            {held && recorder.state === 'recording'
              ? t('capture.releaseHint')
              : waiting
                ? t('capture.keepTalking')
                : recorder.state === 'recording'
              ? t('capture.listening')
              : recorder.atLimit
                ? t('capture.atLimit')
                : t('capture.pausedMobile')}
          </Text>
          {silent && recorder.state === 'recording' && (
            <Text style={{ color: c.warn }} accessibilityRole="alert">
              {t('mic.silentMobile')}
            </Text>
          )}
        </View>
      ) : (
        <TextInput
          ref={input}
          style={[styles.input, { color: c.text }]}
          placeholder={continueFrom ? t('capture.continuePlaceholder') : t('capture.placeholderMobile')}
          placeholderTextColor={c.muted}
          value={text}
          onChangeText={typed}
          multiline
          editable={busy === null}
          accessibilityLabel={continueFrom ? t('capture.textToAdd') : t('capture.text')}
        />
      )}

      {busy ? (
        <View style={styles.busy} accessibilityLiveRegion="polite">
          <ActivityIndicator color={c.accent} />
          <Text style={{ color: c.muted }}>{busy === 'transcribing' ? t('capture.transcribing') : t('capture.understanding')}</Text>
        </View>
      ) : (
        !hasAudio &&
        savedMessage && (
          <Text style={{ color: c.muted }}>
            {savedMessage}
            {savedRef && (
              <Text
                style={{ color: c.accent }}
                onPress={() => {
                  setSavedMessage(null)
                  void itemsApi.delete([savedRef]).then(() => queryClient.invalidateQueries())
                }}
                accessibilityRole="button">
                {'  '}
                {t('common.undo')}
              </Text>
            )}
            {savedLink && (
              <Text style={{ color: c.accent }} onPress={() => router.push({ pathname: savedLink as never, params: { edit: '1' } })} accessibilityRole="link">
                {'  '}
                {t('common.edit')}
              </Text>
            )}
          </Text>
        )
      )}
      {error && <Text style={{ color: c.danger }}>{error}</Text>}

      {drawer && !continueFrom && (
        <ScrollView style={styles.drawer} contentContainerStyle={{ paddingBottom: 4 }} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
          <MediaEditor pending={media} onPending={setMedia} bare />
          {aiReadsMedia === false && media.length > 0 && (
            <Text style={{ color: c.muted, fontSize: 13, marginTop: 6 }}>{t('capture.mediaNotRead')}</Text>
          )}
        </ScrollView>
      )}

      {asking && (
        <View style={[styles.consent, { borderColor: c.accent, backgroundColor: c.accentSoft }]} accessibilityRole="alert">
          <Text style={{ color: c.text, fontWeight: '700' }}>{t('consent.mediaTitle')}</Text>
          <Text style={{ color: c.text }}>{t('consent.mediaBody')}</Text>
          <Text style={{ color: c.muted, fontSize: 13 }}>{t('consent.settingsNote')}</Text>
          <View style={styles.consentActions}>
            <Button title={t('consent.notNow')} variant="link" onPress={() => void answer(false)} />
            <Button title={t('consent.agree')} variant="primary" onPress={() => void answer(true)} />
          </View>
        </View>
      )}

      <View style={styles.actions}>
        {/* Photos and files for the new entry, tucked away in a drawer. */}
        {!continueFrom && (
          <Pressable
            onPress={() => setDrawer((d) => !d)}
            disabled={busy !== null}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={t('capture.attach')}
            accessibilityState={{ expanded: drawer, disabled: busy !== null }}
            style={[
              styles.attach,
              { borderColor: drawer ? c.accent : c.border, backgroundColor: drawer ? c.accentSoft : c.surface, opacity: busy !== null ? 0.5 : 1 },
            ]}>
            <Ionicons name="attach-outline" size={22} color={drawer ? c.accent : c.muted} />
            {media.length > 0 && (
              <View style={[styles.attachCount, { backgroundColor: c.accent }]}>
                <Text style={styles.attachCountText}>{media.length}</Text>
              </View>
            )}
          </Pressable>
        )}
        <View style={styles.buttons}>
          {hasAudio ? (
            <>
              {recorder.state === 'paused' && !waiting && <SegmentPlayer segments={recorder.segments} />}
              {/* Discard the recording: a round X (the word looked like text, not a button - 2026-11-09). */}
              <Pressable
                onPress={() => void recorder.discard()}
                disabled={busy !== null}
                hitSlop={6}
                style={({ pressed }) => [styles.discard, { borderColor: c.danger, opacity: busy !== null ? 0.5 : pressed ? 0.7 : 1 }]}
                accessibilityRole="button"
                accessibilityLabel={t('capture.discard')}>
                <Ionicons name="close" size={22} color={c.danger} />
              </Pressable>
              <SendButtons
                newEntry={!continueFrom}
                label={t('capture.sendRecording')}
                onSend={(saveNow) => withConsent(() => void send(saveNow))}
                disabled={busy !== null || (recorder.seconds < 1 && recorder.segments.length === 0)}
              />
            </>
          ) : (
            <>
              {continueFrom?.onClose && busy === null && <Button title={t('common.cancel')} variant="link" onPress={continueFrom.onClose} />}
              {(text.trim() !== '' || (!continueFrom && media.length > 0 && aiReadsMedia !== false)) && (
                <SendButtons newEntry={!continueFrom} label={t('capture.send')} onSend={submitText} disabled={busy !== null} />
              )}
            </>
          )}
        </View>
        {/* Fixed position on the right, so hold-to-talk always hits it. */}
        <MicButton
          state={recorder.state}
          record={startRecording}
          pause={recorder.pause}
          disabled={busy !== null}
          onError={onMicError}
          countdown={waiting ? { key: waitKey, ms: KEEP_TALKING_MS } : null}
        />
      </View>
    </View>
  )
}

/**
 * Sending: a new entry gets Review and the smart Save (saved at once unless
 * something is unclear); adding to an item has one send arrow (its form reviews it).
 */
function SendButtons({
  newEntry,
  label,
  onSend,
  disabled,
}: {
  newEntry: boolean
  label: string
  onSend: (saveNow: boolean) => void
  disabled: boolean
}) {
  const c = useColors()
  return (
    <>
      <Pressable
        onPress={() => onSend(newEntry)}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={newEntry ? t('capture.save') : label}
        accessibilityState={{ disabled }}
        style={[styles.send, { backgroundColor: c.accent, opacity: disabled ? 0.5 : 1 }]}>
        <Ionicons name={newEntry ? 'checkmark' : 'arrow-up'} size={24} color="#fff" />
      </Pressable>
    </>
  )
}

const styles = StyleSheet.create({
  discard: { width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  pending: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
  send: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  review: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, borderWidth: 1, borderRadius: 999, paddingHorizontal: 14 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 12 },
  input: { fontSize: 17, minHeight: 56, textAlignVertical: 'top' },
  recording: { gap: 8, minHeight: 56 },
  recordingRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  time: { fontSize: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
  busy: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  buttons: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'flex-end' },
  attach: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  attachCount: { position: 'absolute', top: -4, end: -4, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  attachCountText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  drawer: { maxHeight: 320 },
  consent: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 6 },
  consentActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  mediaNote: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
})
