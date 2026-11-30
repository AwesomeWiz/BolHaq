import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { INITIAL_SILENCE_TIMEOUT_MS, MAX_RECORDING_MS, SPEECH_TRAILING_SILENCE_MS, startCloudRecording } from '../services/cloudSpeech'

let level = 0
let track: { stop: ReturnType<typeof vi.fn>; muted: boolean }
let page: EventTarget & { hidden: boolean }
let getUserMedia: ReturnType<typeof vi.fn>
let resumeAllowed = true

class FakeContext {
  static current: FakeContext
  state = 'suspended'
  source = { connect: vi.fn(), disconnect: vi.fn() }
  analyser = { fftSize: 512, disconnect: vi.fn(), getFloatTimeDomainData: (data: Float32Array) => data.fill(level) }
  createMediaStreamSource = () => this.source
  createAnalyser = () => this.analyser
  resume = vi.fn(async () => { if (resumeAllowed) this.state = 'running' })
  close = vi.fn(async () => { this.state = 'closed' })
  constructor() { FakeContext.current = this }
}

class FakeRecorder {
  static current: FakeRecorder
  state = 'inactive'
  mimeType = 'audio/webm'
  onstart?: () => void
  onstop?: () => void
  onerror?: () => void
  ondataavailable?: (event: { data: Blob }) => void
  constructor(_stream: unknown, options: { mimeType: string }) {
    this.mimeType = options.mimeType
    FakeRecorder.current = this
  }
  start = vi.fn(() => { this.state = 'recording'; this.onstart?.() })
  stop = vi.fn(() => {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['test clip']) })
    this.onstop?.()
  })
}

function start(mimeType = 'audio/webm') {
  const callbacks = { started: vi.fn(), stopped: vi.fn(), failed: vi.fn(), tick: vi.fn(), sound: vi.fn() }
  const trace = vi.fn()
  return { ...startCloudRecording(mimeType, callbacks, trace), callbacks, trace }
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const stream = () => ({ getTracks: () => [track] })

beforeEach(() => {
  vi.useFakeTimers()
  level = 0
  resumeAllowed = true
  track = { stop: vi.fn(), muted: false }
  page = Object.assign(new EventTarget(), { hidden: false })
  getUserMedia = vi.fn().mockImplementation(async () => stream())
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', { AudioContext: FakeContext })
  vi.stubGlobal('MediaRecorder', FakeRecorder)
})

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('starts Android-compatible recording after stream acquisition and releases the audio graph on manual stop', async () => {
  const listener = vi.spyOn(page, 'removeEventListener')
  const session = start()
  expect(FakeContext.current.resume).toHaveBeenCalledOnce()
  await advance(10)
  expect(session.callbacks.started).toHaveBeenCalledOnce()
  expect(FakeRecorder.current.start).toHaveBeenCalledWith(250)
  session.stop()
  session.stop()
  expect(FakeRecorder.current.stop).toHaveBeenCalledOnce()
  expect(session.callbacks.stopped).toHaveBeenCalledOnce()
  expect(session.trace).toHaveBeenCalledWith('recording-stop', 'user-stop')
  expect(FakeContext.current.source.disconnect).toHaveBeenCalledOnce()
  expect(FakeContext.current.analyser.disconnect).toHaveBeenCalledOnce()
  expect(FakeContext.current.close).toHaveBeenCalledOnce()
  expect(track.stop).toHaveBeenCalledOnce()
  expect(listener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
})

it('reports initial silence once sampling is ready and never hands the empty attempt to transcription', async () => {
  const session = start()
  await advance(INITIAL_SILENCE_TIMEOUT_MS)
  expect(FakeRecorder.current.stop).not.toHaveBeenCalled()
  await advance(400)
  expect(FakeRecorder.current.stop).toHaveBeenCalledOnce()
  expect(session.trace).toHaveBeenCalledWith('recording-stop', 'initial-silence')
  expect(session.callbacks.failed).toHaveBeenCalledExactlyOnceWith('emptySpeech')
  expect(session.callbacks.stopped).not.toHaveBeenCalled()
})

it('ignores a transient startup spike and restarts trailing silence after a pause and quiet speech', async () => {
  const session = start()
  level = 0.25
  await advance(80)
  level = 0
  await advance(700)
  expect(session.trace).not.toHaveBeenCalledWith('speech-detected')
  level = 0.03
  await advance(400)
  expect(session.trace).toHaveBeenCalledWith('speech-detected')
  level = 0
  await advance(650)
  expect(FakeRecorder.current.stop).not.toHaveBeenCalled()
  level = 0.018
  await advance(400)
  level = 0
  await advance(SPEECH_TRAILING_SILENCE_MS + 160)
  expect(FakeRecorder.current.stop).toHaveBeenCalledOnce()
  expect(session.trace).toHaveBeenCalledWith('recording-stop', 'trailing-silence')
  expect(session.callbacks.stopped).toHaveBeenCalledOnce()
})

it('enforces the exact eight-second hard stop while speech continues', async () => {
  const session = start()
  await advance(400)
  level = 0.12
  await advance(MAX_RECORDING_MS - 401)
  expect(FakeRecorder.current.stop).not.toHaveBeenCalled()
  await advance(1)
  expect(FakeRecorder.current.stop).toHaveBeenCalledOnce()
  expect(session.trace).toHaveBeenCalledWith('recording-stop', 'maximum-duration')
  expect(session.callbacks.stopped).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), MAX_RECORDING_MS)
})

it('waits for a suspended context and a live unmuted stream before counting silence', async () => {
  resumeAllowed = false
  const session = start()
  await advance(3_700)
  expect(session.trace).not.toHaveBeenCalledWith('vad-ready')
  expect(FakeRecorder.current.stop).not.toHaveBeenCalled()
  FakeContext.current.state = 'running'
  track.muted = true
  await advance(350)
  expect(session.trace).not.toHaveBeenCalledWith('vad-ready')
  track.muted = false
  await advance(300)
  expect(session.trace).toHaveBeenCalledWith('context-running')
  expect(session.trace).toHaveBeenCalledWith('vad-ready')
  level = 0.04
  await advance(400)
  expect(FakeRecorder.current.stop).not.toHaveBeenCalled()
  session.cancel()
  expect(session.callbacks.stopped).not.toHaveBeenCalled()
})

it('survives visibility changes during permission and discards a stream resolved after a language change', async () => {
  const oldTrack = { stop: vi.fn(), muted: false }
  let release!: (value: unknown) => void
  getUserMedia.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  const old = start()
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  expect(old.callbacks.failed).not.toHaveBeenCalled()
  old.cancel('language-change')
  page.hidden = false
  const next = start()
  release({ getTracks: () => [oldTrack] })
  await advance(100)
  expect(oldTrack.stop).toHaveBeenCalledOnce()
  expect(old.trace).toHaveBeenCalledWith('recording-stop', 'language-change')
  expect(old.callbacks.started).not.toHaveBeenCalled()
  expect(next.callbacks.started).toHaveBeenCalledOnce()
  next.cancel()
})

it('isolates repeated sessions from stale callbacks and timers', async () => {
  const old = start()
  await advance(400)
  level = 0.08
  await advance(300)
  level = 0
  await advance(300)
  const staleStop = FakeRecorder.current.onstop
  const staleError = FakeRecorder.current.onerror
  old.cancel('stale-session')
  const next = start()
  await advance(500)
  staleStop?.()
  staleError?.()
  await advance(SPEECH_TRAILING_SILENCE_MS)
  expect(old.callbacks.stopped).not.toHaveBeenCalled()
  expect(old.callbacks.failed).not.toHaveBeenCalled()
  expect(next.callbacks.started).toHaveBeenCalledOnce()
  expect(FakeRecorder.current.stop).not.toHaveBeenCalled()
  next.stop()
  expect(next.callbacks.stopped).toHaveBeenCalledOnce()
})

it.each(['audio/mp4', 'audio/aac'])('delivers the final %s chunk queued after MediaRecorder stop exactly once', async mimeType => {
  const session = start(mimeType)
  await advance(50)
  const recorder = FakeRecorder.current
  expect(recorder.start).toHaveBeenCalledWith()
  recorder.stop.mockImplementationOnce(() => {
    recorder.state = 'inactive'
    recorder.onstop?.()
    setTimeout(() => recorder.ondataavailable?.({ data: new Blob(['first'], { type: mimeType }) }), 25)
    setTimeout(() => recorder.ondataavailable?.({ data: new Blob(['last'], { type: mimeType }) }), 50)
  })
  session.stop()
  session.stop()
  await advance(200)
  expect(recorder.stop).toHaveBeenCalledOnce()
  expect(session.callbacks.stopped).toHaveBeenCalledOnce()
  const blob = session.callbacks.stopped.mock.calls[0][0] as Blob
  expect(blob.type).toBe(mimeType)
  expect(await blob.text()).toBe('firstlast')
  expect(session.trace).toHaveBeenCalledWith('audio-finalized', 'user-stop', {
    mimeType, blobSize: 9, durationMs: 50,
  })
  expect(track.stop).toHaveBeenCalledOnce()
})

it('keeps recording tracks open for ordinary asynchronous data-before-stop and uses the actual chunk MIME', async () => {
  const session = start('audio/mp4')
  await advance(40)
  const recorder = FakeRecorder.current
  recorder.stop.mockImplementationOnce(() => {
    recorder.state = 'inactive'
    setTimeout(() => {
      recorder.ondataavailable?.({ data: new Blob(['payload'], { type: 'audio/mp4;codecs=mp4a.40.2' }) })
      recorder.onstop?.()
    }, 80)
  })
  session.stop()
  await advance(79)
  expect(track.stop).not.toHaveBeenCalled()
  await advance(1)
  expect(session.trace).toHaveBeenCalledWith('audio-finalized', 'user-stop', {
    mimeType: 'audio/mp4;codecs=mp4a.40.2', blobSize: 7, durationMs: 40,
  })
  expect(session.callbacks.stopped).toHaveBeenCalledOnce()
})

it('rejects a genuinely empty clip and ignores late callbacks from a cancelled session', async () => {
  const old = start('audio/mp4')
  await advance(5)
  const recorder = FakeRecorder.current
  recorder.stop.mockImplementationOnce(() => {
    recorder.state = 'inactive'
    recorder.onstop?.()
  })
  old.stop()
  const staleChunk = recorder.ondataavailable
  old.cancel()
  const next = start('audio/mp4')
  await advance(5)
  staleChunk?.({ data: new Blob(['stale'], { type: 'audio/mp4' }) })
  FakeRecorder.current.stop.mockImplementationOnce(() => {
    FakeRecorder.current.state = 'inactive'
    FakeRecorder.current.onstop?.()
  })
  next.stop()
  await advance(300)
  expect(old.callbacks.stopped).not.toHaveBeenCalled()
  expect(next.callbacks.stopped).not.toHaveBeenCalled()
  expect(next.callbacks.failed).toHaveBeenCalledExactlyOnceWith('emptyAudio')
  expect(next.trace).toHaveBeenCalledWith('audio-finalized', 'user-stop', {
    mimeType: 'audio/mp4', blobSize: 0, durationMs: 5,
  })
})

it('discards an interrupted recorder and allows immediate recovery from errors', async () => {
  const broken = start()
  await advance(10)
  FakeRecorder.current.onerror?.()
  expect(broken.callbacks.failed).toHaveBeenCalledExactlyOnceWith('hardware')
  expect(broken.callbacks.stopped).not.toHaveBeenCalled()
  const next = start()
  await advance(10)
  FakeRecorder.current.onstop?.()
  expect(next.callbacks.failed).toHaveBeenCalledExactlyOnceWith('interrupted')
  expect(next.callbacks.stopped).not.toHaveBeenCalled()
  expect(track.stop).toHaveBeenCalledTimes(2)
})
