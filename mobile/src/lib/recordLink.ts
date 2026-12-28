import { Linking } from 'react-native'
import { claimTicket } from '@/widgets/recordTicket'
import { refreshWidget } from './appearance'
import { requestQuickRecording } from './quickRecord'

/** aiplanner://record?t=<ticket> - what the "Quick recording" widget opens. */
const RECORD_LINK = /^(?:[a-z][a-z0-9+.-]*:)?\/*record\/?(?:\?(.*))?$/i

export const isRecordLink = (url: string) => RECORD_LINK.test(url)

/**
 * Starts the recording a widget link asks for. Only for a real tap: Android can
 * replay the link when the app is later opened from its icon (the ticket tells
 * them apart - widgets/recordTicket.ts).
 */
export function openRecordLink(url: string) {
  const ticket = /(?:^|&)t=([^&]+)/.exec(RECORD_LINK.exec(url)?.[1] ?? '')?.[1]
  if (!claimTicket(ticket)) return
  requestQuickRecording()
  refreshWidget() // the widget's next tap gets a new ticket
}

/**
 * The router waits only 150 ms for the link that opened the app, and then starts
 * without it. Asked again once signed in: a ticket already used does nothing.
 */
export async function catchMissedRecordLink() {
  const url = await Linking.getInitialURL().catch(() => null)
  if (url && isRecordLink(url) && url.includes('t=')) openRecordLink(url)
}
