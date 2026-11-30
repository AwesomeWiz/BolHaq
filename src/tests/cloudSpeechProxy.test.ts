import { afterEach, expect, it, vi } from 'vitest'
import { onRequestPost } from '../../functions/api/speech/transcribe'

const config = { CLOUD_SPEECH_ENABLED: 'true', SARVAM_API_KEY: 'test-placeholder' }
function request(mime: string, locale = 'ml-IN', bytes = new Uint8Array([1, 2, 3])) {
  const form = new FormData()
  form.append('audio', new Blob([bytes], { type: mime }), 'untrusted-name.bin')
  form.append('locale', locale)
  return new Request('https://example.test/api/speech/transcribe', { method: 'POST', body: form })
}

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'recording.m4a', 'ml-IN', 'എനിക്ക് 500 രൂപ കിട്ടി'],
  ['audio/aac', 'audio/aac', 'recording.aac', 'hi-IN', 'मुझे 500 रुपये मिले'],
  ['audio/webm;codecs=opus', 'audio/webm', 'recording.webm', 'ml-IN', 'ഇന്ന് ജോലി ചെയ്തു'],
])('forwards %s with a matching filename and preserves bytes', async (mime, expectedType, filename, locale, transcript) => {
  const provider = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ transcript, debug: 'irrelevant' }))
  vi.stubGlobal('fetch', provider)
  const response = await onRequestPost({ request: request(mime, locale), env: config })
  expect(provider).toHaveBeenCalledOnce()
  const form = provider.mock.calls[0][1]?.body as FormData
  const file = form.get('file') as File
  expect(file.name).toBe(filename)
  expect(file.type).toBe(expectedType)
  expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual([1, 2, 3])
  expect(form.get('language_code')).toBe(locale)
  expect(form.get('model')).toBe('saaras:v4')
  expect(form.get('mode')).toBe('transcribe')
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({ transcript, upstreamStatus: 200 })
})

it('distinguishes disabled configuration, a missing secret, and quota exhaustion without an upstream call', async () => {
  const provider = vi.fn()
  vi.stubGlobal('fetch', provider)
  for (const [env, http, error] of [
    [{}, 503, 'disabled'],
    [{ CLOUD_SPEECH_ENABLED: 'true' }, 503, 'missing_config'],
    [{ ...config, SPEECH_KV: { get: vi.fn().mockResolvedValue('30'), put: vi.fn() } }, 429, 'quota'],
    [{ ...config, SPEECH_KV: { get: vi.fn().mockRejectedValue(new Error('private')), put: vi.fn() } }, 503, 'quota_unavailable'],
  ] as const) {
    const response = await onRequestPost({ request: request('audio/mp4'), env })
    expect(response.status).toBe(http)
    expect(await response.json()).toEqual({ error })
  }
  expect(provider).not.toHaveBeenCalled()
})

it('rejects empty, invalid, oversized and wrong-locale audio before an upstream call', async () => {
  const provider = vi.fn()
  vi.stubGlobal('fetch', provider)
  for (const [input, status, error] of [
    [request('audio/mp4', 'ml-IN', new Uint8Array()), 400, 'empty_audio'],
    [request('audio/mp4-extra'), 415, 'unsupported_format'],
    [request('audio/mp4', 'ml-IN', new Uint8Array(256_001)), 413, 'audio_too_large'],
    [request('audio/mp4', 'en-IN'), 400, 'invalid_locale'],
  ] as const) {
    const response = await onRequestPost({ request: input, env: config })
    expect(response.status).toBe(status)
    expect(await response.json()).toEqual({ error })
  }
  expect(provider).not.toHaveBeenCalled()
})

it.each([
  [401, 502, 'upstream_auth'], [415, 502, 'upstream_rejected'], [429, 429, 'quota'],
  [500, 502, 'upstream_error'], [504, 504, 'upstream_timeout'],
])('classifies Sarvam HTTP %s without forwarding its error body', async (upstream, http, error) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private upstream payload', { status: upstream })))
  const response = await onRequestPost({ request: request('audio/mp4'), env: config })
  expect(response.status).toBe(http)
  expect(await response.json()).toEqual({ error, upstreamStatus: upstream })
})

it('reports invalid successful provider responses separately from no speech', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ unrecognized: 'private' })))
  const response = await onRequestPost({ request: request('audio/mp4'), env: config })
  expect(response.status).toBe(502)
  expect(await response.json()).toEqual({ error: 'invalid_response', upstreamStatus: 200 })
})

it('reports empty Sarvam output as no transcript', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ transcript: '  ' })))
  const response = await onRequestPost({ request: request('audio/mp4'), env: config })
  expect(response.status).toBe(422)
  expect(await response.json()).toEqual({ error: 'no_transcript', upstreamStatus: 200 })
})
