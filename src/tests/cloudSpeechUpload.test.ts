import { afterEach, expect, it, vi } from 'vitest'
import { transcribeBlob } from '../services/cloudSpeech'

const signal = () => new AbortController().signal
afterEach(() => vi.unstubAllGlobals())

it.each([
  ['audio/mp4;codecs=mp4a.40.2', 'recording.m4a', 'audio/mp4'],
  ['audio/aac', 'recording.aac', 'audio/aac'],
  ['audio/webm;codecs=opus', 'recording.webm', 'audio/webm'],
])('uploads %s as %s with sanitized diagnostics', async (mime, name, type) => {
  const transcript = 'എനിക്ക് 1000 രൂപ കിട്ടി'
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ transcript, upstreamStatus: 200 }))
  vi.stubGlobal('fetch', fetch)
  const report = vi.fn()
  expect(await transcribeBlob(new Blob(['audio'], { type: mime }), 'ml-IN', signal(), report))
    .toEqual({ status: 'transcript', text: transcript })
  expect(fetch).toHaveBeenCalledOnce()
  const form = fetch.mock.calls[0][1]?.body as FormData
  expect(form.get('audio')).toMatchObject({ name, type, size: 5 })
  expect(form.get('locale')).toBe('ml-IN')
  expect(report).toHaveBeenNthCalledWith(1, { uploadAttempted: true })
  expect(report).toHaveBeenNthCalledWith(2, { uploadAttempted: true, httpStatus: 200, upstreamStatus: 200, transcriptReturned: true })
  expect(JSON.stringify(report.mock.calls)).not.toContain(transcript)
})

it('rejects empty clips before uploading', async () => {
  const fetch = vi.fn()
  const report = vi.fn()
  vi.stubGlobal('fetch', fetch)
  expect(await transcribeBlob(new Blob([], { type: 'audio/mp4' }), 'hi-IN', signal(), report))
    .toEqual({ status: 'error', code: 'empty' })
  expect(fetch).not.toHaveBeenCalled()
  expect(report).toHaveBeenCalledWith(expect.objectContaining({ uploadAttempted: false, errorCode: 'empty_audio' }))
})

it.each([
  [200, { error: 'no_transcript' }, 'empty', 'no_transcript'],
  [200, { transcript: ' ' }, 'empty', 'no_transcript'],
  [422, { error: 'no_transcript', upstreamStatus: 200 }, 'empty', 'no_transcript'],
  [503, { error: 'missing_config' }, 'disabled', 'missing_config'],
  [415, { error: 'unsupported_format' }, 'format', 'unsupported_format'],
  [502, { error: 'upstream_rejected', upstreamStatus: 415 }, 'server', 'upstream_rejected'],
  [502, { error: 'private unrecognized message', upstreamStatus: 'private' }, 'server', 'http_error'],
])('classifies HTTP %s and keeps diagnostics to allowlisted values', async (status, body, code, errorCode) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(body, { status })))
  const report = vi.fn()
  expect(await transcribeBlob(new Blob(['audio'], { type: 'audio/mp4' }), 'hi-IN', signal(), report))
    .toEqual({ status: 'error', code })
  expect(report).toHaveBeenLastCalledWith({
    uploadAttempted: true, httpStatus: status, upstreamStatus: 'upstreamStatus' in body && typeof body.upstreamStatus === 'number' ? body.upstreamStatus : undefined,
    errorCode, transcriptReturned: false,
  })
})
