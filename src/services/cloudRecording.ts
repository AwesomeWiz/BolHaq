import { diagnosticAudioMime, speechAudioFormat } from '../domain/speechAudio'

export interface CloudRecordingCallbacks {
  started(): void
  sound?(active: boolean): void
  tick(elapsedMs: number): void
  stopped(blob: Blob, durationMs: number): void
  failed(reason: 'permission' | 'format' | 'hardware' | 'interrupted' | 'emptySpeech' | 'emptyAudio'): void
}

export type StopReason = 'user-stop' | 'user-cancel' | 'trailing-silence' | 'initial-silence' |
  'maximum-duration' | 'language-change' | 'recording-error' | 'stale-session' | 'hidden'

export type RecordingEvent = 'request' | 'stream-acquired' | 'recorder-started' | 'context-running' |
  'vad-ready' | 'speech-detected' | 'silence-started' | 'recording-stop' | 'recorder-stopped' | 'audio-data' | 'audio-finalized' | 'close'

type RecordingDetails = { mimeType?: string; blobSize?: number; durationMs?: number }
export type RecordingTrace = (event: RecordingEvent, reason?: StopReason, detail?: RecordingDetails) => void

export const MAX_RECORDING_MS = 8_000
export const INITIAL_SILENCE_TIMEOUT_MS = 3_500
export const SPEECH_TRAILING_SILENCE_MS = 1_300
const FINAL_DATA_WINDOW_MS = 200
const SAMPLE_MS = 80
const CALIBRATION_FRAMES = 3
const MIN_VOICE_RMS = 0.012
const MAX_BASELINE_RMS = 0.025

export function startCloudRecording(mimeType: string, callbacks: CloudRecordingCallbacks, trace?: RecordingTrace) {
  let phase: 'starting' | 'recording' | 'stopping' | 'closed' = 'starting'
  let recorder: MediaRecorder | undefined
  let stream: MediaStream | undefined
  let context: AudioContext | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let analyser: AnalyserNode | undefined
  let cap: ReturnType<typeof setTimeout> | undefined
  let stopWatch: ReturnType<typeof setTimeout> | undefined
  let finalDataWatch: ReturnType<typeof setTimeout> | undefined
  let recorderStopped = false
  let sampling: ReturnType<typeof setInterval> | undefined
  let clock: ReturnType<typeof setInterval> | undefined
  let reason: StopReason | undefined
  let startedAt = 0
  let endedAt = 0
  const chunks: Blob[] = []
  let release!: (completed: boolean) => void
  const released = new Promise<boolean>(resolve => { release = resolve })
  trace?.('request')

  function close(abortRecorder: boolean) {
    if (phase === 'closed') return
    phase = 'closed'
    clearTimeout(cap)
    clearTimeout(stopWatch)
    clearTimeout(finalDataWatch)
    clearInterval(sampling)
    clearInterval(clock)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    if (recorder) {
      recorder.onstart = recorder.onstop = recorder.onerror = recorder.ondataavailable = null
      if (abortRecorder && recorder.state !== 'inactive') {
        try { recorder.stop() } catch { /* The recorder may have already stopped. */ }
      }
    }
    source?.disconnect()
    analyser?.disconnect()
    stream?.getTracks().forEach(track => track.stop())
    if (context && context.state !== 'closed') {
      void context.close().then(() => release(true), () => release(false))
    } else release(true)
    chunks.length = 0
    trace?.('close', reason)
  }

  function fail(issue: Parameters<CloudRecordingCallbacks['failed']>[0], stopReason: StopReason) {
    if (phase === 'closed') return
    reason = stopReason
    trace?.('recording-stop', reason)
    close(true)
    callbacks.failed(issue)
  }

  function onVisibility() {
    // A permission prompt can change visibility before MediaRecorder starts.
    if (document.hidden && (phase === 'recording' || phase === 'stopping')) fail('interrupted', 'hidden')
  }

  function stop(stopReason: StopReason = 'user-stop') {
    if (phase !== 'recording' || !recorder) return
    phase = 'stopping'
    reason = stopReason
    endedAt = Date.now()
    clearTimeout(cap)
    clearInterval(sampling)
    clearInterval(clock)
    trace?.('recording-stop', reason)
    stopWatch = setTimeout(() => fail('hardware', 'recording-error'), 1_000)
    try { recorder.stop() } catch { fail('hardware', 'recording-error') }
  }

  function sampleAudio(activeContext: AudioContext, audio: MediaStream) {
    source = activeContext.createMediaStreamSource(audio)
    const node = activeContext.createAnalyser()
    analyser = node
    node.fftSize = 512
    source.connect(node)
    const samples = new Float32Array(node.fftSize)
    const tracks = audio.getTracks()
    let frames = 0
    let floor = MAX_BASELINE_RMS
    let voiceFrames = 0
    let spoken = false
    let quietMs = 0
    let waitingMs = 0
    let runningReported = false
    sampling = setInterval(() => {
      if (phase !== 'recording') return
      if (activeContext.state !== 'running' || tracks.every(track => track.muted || track.readyState === 'ended')) {
        // An unavailable sample is neither speech nor silence.
        voiceFrames = quietMs = 0
        callbacks.sound?.(false)
        return
      }
      if (!runningReported) {
        runningReported = true
        trace?.('context-running')
      }
      node.getFloatTimeDomainData(samples)
      const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)
      if (frames < CALIBRATION_FRAMES) {
        floor = Math.min(floor, rms)
        if (++frames === CALIBRATION_FRAMES) trace?.('vad-ready')
        return
      }
      const speaking = rms >= Math.max(MIN_VOICE_RMS, floor * (spoken ? 1.35 : 1.7))
      voiceFrames = speaking ? voiceFrames + 1 : 0
      callbacks.sound?.(speaking)
      if (voiceFrames >= 2 && !spoken) {
        spoken = true
        trace?.('speech-detected')
      }
      if (!spoken) {
        waitingMs += SAMPLE_MS
        if (waitingMs >= INITIAL_SILENCE_TIMEOUT_MS && !speaking) stop('initial-silence')
      } else if (speaking) {
        quietMs = 0
      } else {
        if (!quietMs) trace?.('silence-started')
        quietMs += SAMPLE_MS
        if (quietMs >= SPEECH_TRAILING_SILENCE_MS) stop('trailing-silence')
      }
    }, SAMPLE_MS)
  }

  function resumeContext(activeContext: AudioContext) {
    if (activeContext.state === 'suspended') void activeContext.resume().catch(() => {})
  }

  // Request audio activation inside the microphone gesture, before awaiting permission.
  const AudioCtx = typeof window !== 'undefined' &&
    (window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
  if (AudioCtx) {
    try {
      context = new AudioCtx()
      resumeContext(context)
    } catch { /* Manual stop and the hard cap still apply. */ }
  }

  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
  function finalizeRecording() {
    if (phase !== 'stopping') return
    const actualType = chunks.find(chunk => chunk.type)?.type || recorder?.mimeType || mimeType
    const blob = new Blob(chunks, { type: actualType })
    const duration = Math.min(MAX_RECORDING_MS, Math.max(0, endedAt - startedAt))
    trace?.('audio-finalized', reason, { mimeType: diagnosticAudioMime(blob.type), blobSize: blob.size, durationMs: duration })
    close(false)
    if (reason === 'initial-silence') callbacks.failed('emptySpeech')
    else if (!blob.size) callbacks.failed('emptyAudio')
    else callbacks.stopped(blob, duration)
  }

  function attachStream(audio: MediaStream) {
    if (phase === 'closed') { audio.getTracks().forEach(track => track.stop()); return }
    stream = audio
    trace?.('stream-acquired')
    try { recorder = new MediaRecorder(audio, { mimeType }) } catch { fail('format', 'recording-error'); return }
    recorder.ondataavailable = event => {
      if (phase === 'closed') return
      trace?.('audio-data', reason, { mimeType: diagnosticAudioMime(event.data.type || recorder?.mimeType || mimeType),
        blobSize: event.data.size })
      if (event.data.size > 0) chunks.push(event.data)
    }
    recorder.onstart = () => {
      if (phase !== 'starting') return
      phase = 'recording'
      startedAt = Date.now()
      trace?.('recorder-started', undefined, { mimeType: diagnosticAudioMime(recorder?.mimeType || mimeType) })
      if (context) {
        try { resumeContext(context); sampleAudio(context, audio) } catch { /* Fall back to the hard cap. */ }
      }
      clock = setInterval(() => callbacks.tick(Date.now() - startedAt), 100)
      callbacks.started()
    }
    recorder.onstop = () => {
      if (phase === 'closed' || recorderStopped) return
      recorderStopped = true
      trace?.('recorder-stopped', reason)
      if (phase !== 'stopping') { fail('interrupted', 'recording-error'); return }
      clearTimeout(stopWatch)
      // The browser normally delivers the final data before stop. Keep an empty
      // session briefly open in case the final callback was queued late.
      if (chunks.length || reason === 'initial-silence') finalizeRecording()
      else finalDataWatch = setTimeout(finalizeRecording, FINAL_DATA_WINDOW_MS)
    }
    recorder.onerror = () => fail('hardware', 'recording-error')
    cap = setTimeout(() => {
      if (phase === 'starting') fail('hardware', 'recording-error')
      else stop('maximum-duration')
    }, MAX_RECORDING_MS)
    // MP4/AAC can be finalized as a single file since uploads happen after capture.
    // Keep the existing timesliced path for Opus containers.
    const type = speechAudioFormat(mimeType)?.type
    if (type === 'audio/mp4' || type === 'audio/aac') recorder.start()
    else recorder.start(250)
  }

  void (async () => {
    try {
      attachStream(await navigator.mediaDevices.getUserMedia({ audio: true, video: false }))
    } catch (error) {
      const denied = error instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(error.name)
      queueMicrotask(() => fail(denied ? 'permission' : 'hardware', 'recording-error'))
    }
  })()

  return {
    released,
    stop: () => stop(),
    cancel(stopReason: StopReason = 'user-cancel') {
      if (phase === 'closed') return
      reason = stopReason
      trace?.('recording-stop', reason)
      close(true)
    },
  }
}
