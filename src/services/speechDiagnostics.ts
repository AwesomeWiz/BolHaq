import type { Locale } from '../locales'
import type { RecordingEvent, StopReason } from './cloudRecording'

export type RecognitionAPI = 'standard' | 'webkit' | 'unavailable'
export type SpeechPhase = 'starting' | 'listening' | 'processing' | 'finishing' | 'closed'

type EventName = 'request' | 'start' | 'audiostart' | 'soundstart' | 'speechstart' | 'audioend' | 'speechend' | 'result' |
  'nomatch' | 'error' | 'end' | 'cancel' | 'timeout' | 'close'
type TraceEntry = {
  event: EventName | RecordingEvent | 'transcription-requested' | 'transcription-completed' | 'transcription-failed' | 'transcription-cancelled'
  session: number
  interfaceLocale: Locale
  requestedLocale: Locale
  phase: SpeechPhase
  api: RecognitionAPI | 'cloud'
  stopReason?: StopReason
  transcriptReturned?: boolean
  errorCode?: string
  errorMessage?: string
  mimeType?: string
  blobSize?: number
  durationMs?: number
  uploadAttempted?: boolean
  httpStatus?: number
  upstreamStatus?: number
}
type TimedEntry = TraceEntry & { time: string }

let entries: readonly TimedEntry[] = []
const listeners = new Set<() => void>()

export function speechDebugEnabled() {
  return typeof window !== 'undefined' &&
    new URLSearchParams(window.location?.search ?? '').get('speech-debug') === '1'
}

export function recordSpeechEvent(entry: TraceEntry) {
  if (!speechDebugEnabled()) return
  // Diagnostic history is capped and in memory only.
  entries = [...entries.slice(-63), { ...entry, time: new Date().toISOString().slice(11, 23) }]
  listeners.forEach(listener => listener())
}

let cloudSession = 0

export function cloudSpeechTrace(locale: Locale) {
  const session = ++cloudSession
  return (event: TraceEntry['event'], phase: SpeechPhase, detail?: Pick<TraceEntry, 'stopReason' | 'errorCode' | 'transcriptReturned' | 'mimeType' | 'blobSize' | 'durationMs' | 'uploadAttempted' | 'httpStatus' | 'upstreamStatus'>) =>
    recordSpeechEvent({ event, phase, session, api: 'cloud', interfaceLocale: locale, requestedLocale: locale, ...detail })
}

export function subscribeSpeechDiagnostics(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function speechDiagnosticSnapshot() { return entries }

export function clearSpeechDiagnostics() {
  entries = []
  listeners.forEach(listener => listener())
}
