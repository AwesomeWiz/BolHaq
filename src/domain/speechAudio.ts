const extensions = new Map([
  ['audio/mp4', 'm4a'], ['audio/aac', 'aac'], ['audio/webm', 'webm'], ['audio/ogg', 'ogg'],
  ['audio/wav', 'wav'], ['audio/mpeg', 'mp3'], ['audio/flac', 'flac'],
])

export function diagnosticAudioMime(mime: string) {
  const format = speechAudioFormat(mime)
  if (!format) return 'unrecognized'
  const codecs = /;\s*codecs="?((?:mp4a(?:\.\d+){0,3}|aac|opus|vorbis|flac))"?\s*$/i.exec(mime)?.[1]
  return codecs ? `${format.type};codecs=${codecs.toLowerCase()}` : format.type
}

export const MAX_SPEECH_AUDIO_BYTES = 256_000

export function speechAudioFormat(mime: string) {
  const type = mime.split(';', 1)[0].trim().toLowerCase()
  const extension = extensions.get(type)
  return extension ? { type, filename: `recording.${extension}` } : undefined
}
