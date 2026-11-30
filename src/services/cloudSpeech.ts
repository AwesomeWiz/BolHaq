// Cloud speech-to-text client using the BolHaq backend proxy.
// No Sarvam credentials are present in this file.

export type CloudSpeechLocale = 'hi-IN' | 'ml-IN'
export type CloudSpeechResult =
  | { status: 'transcript'; text: string }
  | { status: 'error'; code: 'quota' | 'disabled' | 'timeout' | 'format' | 'size' | 'server' | 'network' }

const CLOUD_ENDPOINT = '/api/speech/transcribe'

// Supported recording MIME types in preference order for Indian-language audio.
// AAC/mp4 is the only format reliably supported on iOS Safari.
// Opus/webm is preferred on Android and desktop Chrome.
const PREFERRED_TYPES = [
  'audio/mp4',
  'audio/aac',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
]

export function supportedMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  return PREFERRED_TYPES.find(type => MediaRecorder.isTypeSupported(type))
}

export function cloudSpeechAvailable(): boolean {
  return typeof MediaRecorder !== 'undefined' && supportedMimeType() !== undefined
}

export async function transcribeBlob(
  blob: Blob,
  locale: CloudSpeechLocale,
  signal: AbortSignal,
): Promise<CloudSpeechResult> {
  const form = new FormData()
  form.append('audio', blob, `recording.${mimeToExtension(blob.type)}`)
  form.append('locale', locale)

  try {
    const response = await fetch(CLOUD_ENDPOINT, {
      method: 'POST',
      body: form,
      signal,
    })

    if (!response.ok) {
      const code = errorCodeFromStatus(response.status)
      return { status: 'error', code }
    }

    const json = await response.json() as unknown
    if (!isTranscriptResponse(json)) return { status: 'error', code: 'server' }
    return { status: 'transcript', text: json.transcript }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { status: 'error', code: 'timeout' }
    }
    return { status: 'error', code: 'network' }
  }
}

function mimeToExtension(mime: string): string {
  if (mime.startsWith('audio/mp4') || mime.startsWith('audio/aac')) return 'm4a'
  if (mime.startsWith('audio/webm')) return 'webm'
  if (mime.startsWith('audio/ogg')) return 'ogg'
  return 'bin'
}

function errorCodeFromStatus(status: number): CloudSpeechResult & { status: 'error' } extends { code: infer C } ? C : never {
  if (status === 429) return 'quota'
  if (status === 503 || status === 404) return 'disabled'
  if (status === 408 || status === 504) return 'timeout'
  if (status === 400 || status === 413 || status === 415) return 'format'
  return 'server'
}

function isTranscriptResponse(value: unknown): value is { transcript: string } {
  return (
    typeof value === 'object' && value !== null &&
    'transcript' in value && typeof (value as Record<string, unknown>).transcript === 'string'
  )
}

export { startCloudRecording, MAX_RECORDING_MS, INITIAL_SILENCE_TIMEOUT_MS, SPEECH_TRAILING_SILENCE_MS } from './cloudRecording'
