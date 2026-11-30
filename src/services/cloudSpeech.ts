import { MAX_SPEECH_AUDIO_BYTES, speechAudioFormat } from '../domain/speechAudio'

export type CloudSpeechLocale = 'hi-IN' | 'ml-IN'
type CloudSpeechIssue = 'quota' | 'disabled' | 'timeout' | 'format' | 'size' | 'server' | 'network' | 'empty'
export type CloudSpeechResult =
  | { status: 'transcript'; text: string }
  | { status: 'error'; code: CloudSpeechIssue }

export type UploadDetails = {
  uploadAttempted: boolean
  httpStatus?: number
  upstreamStatus?: number
  errorCode?: string
  transcriptReturned?: boolean
}

const categoryToIssue = {
  disabled: 'disabled', missing_config: 'disabled', quota: 'quota', quota_unavailable: 'server',
  invalid_body: 'format', invalid_locale: 'format', missing_audio: 'format', unsupported_format: 'format',
  empty_audio: 'empty', audio_too_large: 'size', upstream_auth: 'server', upstream_rejected: 'server',
  upstream_timeout: 'timeout', upstream_error: 'server', invalid_response: 'server', no_transcript: 'empty',
} as const satisfies Record<string, CloudSpeechIssue>

// Preserve WebM support while preferring MP4/AAC when the browser supports them.
const PREFERRED_TYPES = [
  'audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg',
]

export function supportedMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  return PREFERRED_TYPES.find(type => MediaRecorder.isTypeSupported(type))
}

export function cloudSpeechAvailable(): boolean {
  return supportedMimeType() !== undefined
}

export async function transcribeBlob(
  blob: Blob,
  locale: CloudSpeechLocale,
  signal: AbortSignal,
  onDetails?: (detail: UploadDetails) => void,
): Promise<CloudSpeechResult> {
  let uploadAttempted = false
  let httpStatus: number | undefined
  let upstreamStatus: number | undefined

  function failure(code: CloudSpeechIssue, errorCode: string): CloudSpeechResult {
    onDetails?.({ uploadAttempted, httpStatus, upstreamStatus, errorCode, transcriptReturned: false })
    return { status: 'error', code }
  }

  if (signal.aborted) return failure('timeout', 'aborted')
  if (!blob.size) return failure('empty', 'empty_audio')
  if (blob.size > MAX_SPEECH_AUDIO_BYTES) return failure('size', 'audio_too_large')
  const format = speechAudioFormat(blob.type)
  if (!format) return failure('format', 'unsupported_format')

  const form = new FormData()
  form.append('audio', blob.slice(0, blob.size, format.type), format.filename)
  form.append('locale', locale)

  try {
    uploadAttempted = true
    onDetails?.({ uploadAttempted })
    const response = await fetch('/api/speech/transcribe', { method: 'POST', body: form, signal })
    httpStatus = response.status
    const raw: unknown = await Promise.resolve().then(() => response.json()).catch(() => null)
    const body = raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined
    const status = body?.upstreamStatus
    if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status < 600) upstreamStatus = status
    const category = body?.error
    if (typeof category === 'string' && Object.hasOwn(categoryToIssue, category)) {
      return failure(categoryToIssue[category as keyof typeof categoryToIssue], category)
    }
    if (!response.ok) return failure(statusIssue(response.status), 'http_error')
    if (typeof body?.transcript !== 'string') return failure('server', 'invalid_response')
    const text = body.transcript.trim()
    if (!text) return failure('empty', 'no_transcript')
    onDetails?.({ uploadAttempted, httpStatus, upstreamStatus, transcriptReturned: true })
    return { status: 'transcript', text }
  } catch (error) {
    if (signal.aborted || error instanceof DOMException && error.name === 'AbortError') {
      return failure('timeout', 'aborted')
    }
    return failure('network', 'network_error')
  }
}

function statusIssue(status: number): CloudSpeechIssue {
  if (status === 429) return 'quota'
  if (status === 503 || status === 404) return 'disabled'
  if (status === 408 || status === 504) return 'timeout'
  if (status === 413) return 'size'
  if (status === 400 || status === 415) return 'format'
  return 'server'
}

export { startCloudRecording, MAX_RECORDING_MS, INITIAL_SILENCE_TIMEOUT_MS, SPEECH_TRAILING_SILENCE_MS } from './cloudRecording'
