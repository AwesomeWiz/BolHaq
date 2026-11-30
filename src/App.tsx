import { useCallback, useEffect, useRef, useState } from 'react'
import { DatabaseBackup, FileText, LayoutList, MessageSquareText } from 'lucide-react'
import { AppHeader, BalanceReplay, EmployerCard, LocalFooter, ManualActions, TransactionList, WageBalance } from './components/LedgerPanels'
import { EntryDialog } from './components/EntryDialog'
import { BackupPanel } from './components/BackupPanel'
import { GuidedTour, VoiceGuide } from './components/VoiceGuide'
import { SpeechDiagnostics } from './components/SpeechDiagnostics'
import { cloudSpeechTrace, speechDebugEnabled } from './services/speechDiagnostics'
import { VoicePanel } from './components/VoicePanel'
import { ToolDialog } from './components/ToolDialog'
import { WageReports } from './components/WageReports'
import { WorksiteChoice } from './components/WorksiteChoice'
import type { ReportView } from './components/WageReports'
import type { VoiceFeedback } from './components/VoicePanel'
import { LedgerError, totals, validateProposal } from './domain/ledger'
import type { Ledger } from './domain/ledger'
import { worksiteOverview } from './domain/reports'
import { balanceAnswer } from './features/balanceAnswer'
import type { BalanceAnswer } from './features/balanceAnswer'
import { interpretIntent } from './domain/interpretIntent'
import type { InterpretationIssue } from './domain/interpretIntent'
import { draftFromIntent, newDraft, reviewDraft, withInlineEdits } from './features/proposals'
import type { Draft, Editor } from './features/proposals'
import { languages, money } from './locales'
import type { Locale } from './locales'
import type { Messages } from './locales/en'
import { onboarding, tourSteps } from './locales/onboarding'
import { tourNarration } from './services/tourNarration'
import type { PlaybackResult } from './services/readAloud'
import { wageTools } from './locales/wageTools'
import { speechToText } from './services/speech'
import {
  speakBalanceHybrid, textToSpeech,
  cancelCloudTts,
} from './services/readAloud'
import {
  cloudSpeechAvailable, startCloudRecording, supportedMimeType, transcribeBlob,
} from './services/cloudSpeech'
import type { StopReason } from './services/cloudRecording'
import type { CloudSpeechLocale, UploadDetails } from './services/cloudSpeech'
import { ledgerStore } from './services/storage'

function preferredLocale(): Locale {
  try {
    return languages.find(language => language.code === localStorage.getItem('bolhaq-language'))?.code ?? 'en-IN'
  } catch {
    return 'en-IN'
  }
}

function shouldShowGuide(ledger: Ledger) {
  if (ledger.employers.length) return false
  try {
    const outcome = localStorage.getItem('bolhaq-guide-complete')
    return outcome !== '1' && outcome !== 'completed' && outcome !== 'skipped'
  } catch { return true }
}

const CLOUD_CONSENT_KEY = 'bolhaq-cloud-speech-consent'

function getCloudConsent(): boolean | null {
  try {
    const val = localStorage.getItem(CLOUD_CONSENT_KEY)
    if (val === 'granted') return true
    if (val === 'denied') return false
    return null
  } catch {
    return null
  }
}

function setCloudConsent(granted: boolean) {
  try {
    localStorage.setItem(CLOUD_CONSENT_KEY, granted ? 'granted' : 'denied')
  } catch { /* Ignore */ }
}

function shouldRouteToCloud(locale: Locale, isServiceBlocked: boolean): boolean {
  if (locale !== 'hi-IN' && locale !== 'ml-IN') return false
  if (!cloudSpeechAvailable()) return false

  // If Malayalam browser speech returned service-not-allowed, route to cloud
  if (locale === 'ml-IN' && isServiceBlocked) return true

  // On iOS devices, Safari speech recognition is notoriously broken for hi-IN/ml-IN
  const isIOS = typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
  if (isIOS) return true

  // For testing / desktop where cloud is enabled and browser returns unsupported/blocked
  if (isServiceBlocked) return true

  return false
}

type ToolView = ReportView | { view: 'backup' }
type VoiceOrigin = { locale: Locale; released: Promise<boolean> }
type PlaybackArea = 'card' | 'answer'
type SiteRequest = { scope: 'select' | 'balance'; siteId?: string; message?: keyof Messages; transcript?: string; voice?: VoiceOrigin }
const clarification: Record<InterpretationIssue, keyof Messages> = {
  amount: 'clarifyAmount', details: 'clarify', worksite: 'clarifyWorksite', wholeDays: 'clarifyWholeDays',
  worksiteAmbiguous: 'clarifyDuplicateWorksite', paymentState: 'clarifyPaymentState', oneAction: 'clarifyOneAction',
}

export default function App() {
  const [locale, setLocale] = useState(preferredLocale)
  const [ledger, setLedger] = useState<Ledger | null>(null)
  const [loadingFailed, setLoadingFailed] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [tool, setTool] = useState<ToolView>()
  const [siteRequest, setSiteRequest] = useState<SiteRequest>()
  const [commandEdit, setCommandEdit] = useState({ text: '', version: 0 })
  const [guide, setGuide] = useState(false)
  const [tourIndex, setTourIndex] = useState<number | null>(null)
  const [tourPlayback, setTourPlayback] = useState<PlaybackResult>()
  const tourTrigger = useRef<HTMLButtonElement>(null)
  const tourPlaybackVersion = useRef(0)
  const [malayalamSpeechBlocked, setMalayalamSpeechBlocked] = useState(false)
  const [feedback, setFeedback] = useState<VoiceFeedback>({ status: 'idle' })
  const [saving, setSaving] = useState(false)
  const [lastSavedId, setLastSavedId] = useState<string>()
  const [playback, setPlayback] = useState<{ area: PlaybackArea; message: keyof Messages }>()
  const [voiceBalance, setVoiceBalance] = useState<BalanceAnswer>()
  const [showConsentModal, setShowConsentModal] = useState(false)

  const lock = useRef(false)
  const playbackVersion = useRef(0)
  const recognition = useRef<ReturnType<typeof speechToText.listen> | null>(null)
  const capturing = useRef(false)
  const releasingCapture = useRef<Promise<boolean> | null>(null)
  const cloudRecordingRef = useRef<ReturnType<typeof startCloudRecording> | null>(null)
  const cloudGeneration = useRef(0)
  const uploadAbortRef = useRef<AbortController | null>(null)
  const isCloudRecordingActive = useRef(false)

  const language = languages.find(option => option.code === locale) ?? languages[0]
  const t = language.messages
  const w = wageTools(locale)

  const useCloud = shouldRouteToCloud(locale, malayalamSpeechBlocked)

  const stopTourAudio = useCallback((clearStatus = true) => {
    tourPlaybackVersion.current++
    tourNarration.cancel()
    if (clearStatus) setTourPlayback(undefined)
  }, [])

  const stopBalanceAudio = useCallback((clearStatus = true) => {
    playbackVersion.current++
    textToSpeech.cancel()
    cancelCloudTts()
    if (clearStatus) setPlayback(undefined)
  }, [])

  const cancelSpeech = useCallback((reason: StopReason = 'user-cancel') => {
    stopTourAudio()
    recognition.current?.cancel()
    recognition.current = null
    capturing.current = false
    stopBalanceAudio()
    setVoiceBalance(undefined)

    // Invalidate callbacks before stopping resources, since some browsers finish asynchronously.
    cloudGeneration.current++
    uploadAbortRef.current?.abort()
    uploadAbortRef.current = null
    cloudRecordingRef.current?.cancel(reason)
    cloudRecordingRef.current = null
    isCloudRecordingActive.current = false
    setShowConsentModal(false)
  }, [stopTourAudio, stopBalanceAudio])

  useEffect(() => {
    let mounted = true
    textToSpeech.prime()
    void ledgerStore.read().then(data => {
      if (mounted) { setLedger(data); setGuide(shouldShowGuide(data)) }
    }, () => { if (mounted) setLoadingFailed(true) })
    return () => {
      mounted = false
      recognition.current?.cancel()
      speechToText.cancel()
      stopTourAudio(false)
      stopBalanceAudio(false)
      cloudRecordingRef.current?.cancel('stale-session')
      uploadAbortRef.current?.abort()
    }
  }, [stopTourAudio, stopBalanceAudio])

  useEffect(() => { document.documentElement.lang = locale }, [locale])

  useEffect(() => {
    const sync = () => {
      document.documentElement.toggleAttribute('data-inactive', document.hidden)
      if (document.hidden) {
        stopTourAudio()
        stopBalanceAudio()
        if (capturing.current && recognition.current) {
          recognition.current.cancel()
          recognition.current = null
          capturing.current = false
          setFeedback({ status: 'error', message: 'speechInterrupted' })
        }
        // The recorder handles visibility after capture starts. A native permission
        // prompt can hide the page while stream acquisition is pending.
        if (uploadAbortRef.current) {
          cancelSpeech('hidden')
          setFeedback({ status: 'error', message: 'speechInterrupted' })
        }
      }
    }
    sync()
    const onPageHide = () => cancelSpeech('hidden')
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', sync)
      document.documentElement.removeAttribute('data-inactive')
    }
  }, [stopTourAudio, stopBalanceAudio, cancelSpeech])

  function changeLanguage(next: Locale) {
    if (next === locale) return
    cancelSpeech('language-change')
    speechToText.cancel()
    setLocale(next)
    if (tourIndex !== null) playTour(tourIndex, next)
    setFeedback({ status: 'idle' })
    try { localStorage.setItem('bolhaq-language', next) } catch { /* Ignore */ }
  }

  function openManual(kind: Draft['kind']) {
    if (!ledger) return
    cancelSpeech()
    setFeedback({ status: 'idle' })
    setEditor({ draft: newDraft(kind, ledger), stage: 'edit' })
  }

  function openTool(next: ToolView, transcript?: string) {
    if (!ledger || lock.current) return
    cancelSpeech()
    setFeedback({ status: 'idle', transcript })
    setTool(next)
  }

  function playTour(index: number, languageCode: Locale) {
    stopTourAudio()
    if (recognition.current || releasingCapture.current || isCloudRecordingActive.current || uploadAbortRef.current || document.hidden) return
    stopBalanceAudio()
    const version = tourPlaybackVersion.current
    const step = tourSteps[index]
    void tourNarration.play(step, languageCode, onboarding(languageCode).steps[step][1]).then(result => {
      if (version === tourPlaybackVersion.current) setTourPlayback(result)
    })
  }

  function startTour(trigger: HTMLButtonElement) {
    cancelSpeech()
    tourTrigger.current = trigger
    setFeedback({ status: 'idle' })
    setGuide(false)
    moveTour(0)
  }

  function moveTour(index: number) {
    setTourIndex(index)
    playTour(index, locale)
  }

  function dismissGuide(outcome: 'completed' | 'skipped') {
    stopTourAudio()
    setGuide(false)
    setTourIndex(null)
    try { localStorage.setItem('bolhaq-guide-complete', outcome) } catch { /* Ignore */ }
    if (tourIndex !== null) requestAnimationFrame(() => {
      const trigger = tourTrigger.current
      if (trigger?.isConnected) trigger.focus()
      else document.getElementById('voice-help-button')?.focus()
    })
  }

  async function restoreBackup(content: string) {
    if (lock.current) throw new LedgerError('changed')
    lock.current = true
    setSaving(true)
    try {
      setLedger(await ledgerStore.restore(content))
      setLastSavedId(undefined)
      setGuide(false)
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  async function selectEmployer(id: string) {
    if (lock.current) return
    cancelSpeech()
    lock.current = true
    setSaving(true)
    setFeedback({ status: 'idle' })
    try {
      setLedger(await ledgerStore.select(id))
      setLastSavedId(undefined)
    } catch {
      setFeedback({ status: 'error', message: 'storage' })
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  function showSiteBalance(transcript: string | undefined, named: boolean, siteId: string, voice?: VoiceOrigin) {
    const site = ledger?.employers.find(employer => employer.id === siteId)
    if (!ledger || !site) {
      setFeedback({ status: 'error', message: 'chooseEmployer', transcript })
      return
    }
    const { balance } = totals(ledger, site.id)
    const template = balance === 0 ? t.settledReply : balance < 0 ? t.advanceReply : t.balanceReply
    const label = named ? `${site.name} · ` : ''
    const reply = label + template.replace('{amount}', money(Math.abs(balance), locale))
    setFeedback({ status: 'success', transcript, reply })
    if (voice) speakVoiceAnswer(balanceAnswer(BigInt(balance), voice.locale, t, site.name), voice)
  }

  function speakVoiceAnswer(answer: BalanceAnswer, origin: VoiceOrigin) {
    setVoiceBalance(answer)
    playAnswer(answer, 'answer', false, origin.released)
  }

  function playAnswer(answer: BalanceAnswer, area: PlaybackArea, replay: boolean, release?: Promise<boolean>) {
    const version = ++playbackVersion.current
    function start(released = true) {
      if (version !== playbackVersion.current || document.hidden) return
      if (!released) {
        setPlayback({ area, message: 'tapToHearBalance' })
        return
      }
      if (recognition.current || releasingCapture.current || isCloudRecordingActive.current || uploadAbortRef.current) return
      stopTourAudio()
      textToSpeech.cancel()
      setPlayback({ area, message: 'reading' })
      void speakBalanceHybrid(answer, answer.locale, answer.text, replay).then(result => {
        if (version !== playbackVersion.current || result === 'cancelled') return
        const message = result === 'blocked' ? 'tapToHearBalance' : result === 'unavailable' ? 'voiceUnavailable' :
          result === 'failed' ? 'playbackError' : result === 'cloud-quota' ? 'cloudTtsQuota' :
            result === 'cloud-failed' || result === 'cloud-disabled' ? 'cloudTtsError' : undefined
        setPlayback(message ? { area, message } : undefined)
      })
    }
    if (release) void release.then(start)
    else start()
  }

  function readCurrentWorksite() {
    if (!ledger || lock.current || recognition.current || isCloudRecordingActive.current || uploadAbortRef.current) return
    const site = ledger.employers.find(employer => employer.id === ledger.activeId)
    if (site) {
      const { balance } = totals(ledger, site.id)
      playAnswer(balanceAnswer(BigInt(balance), locale, t, site.name), 'card', true, releasingCapture.current ?? undefined)
    }
  }

  function handleCommand(command: string, voice?: VoiceOrigin) {
    if (!ledger || lock.current || (voice && voice.locale !== locale)) return
    stopTourAudio()
    stopBalanceAudio()
    setVoiceBalance(undefined)
    const parsed = interpretIntent(command, { worksites: ledger.employers, activeWorksiteId: ledger.activeId })
    const transcript = voice ? parsed.original : undefined
    const message = parsed.issue && clarification[parsed.issue]
    const reference = 'reference' in parsed ? parsed.reference : undefined
    if (parsed.intent === 'PAYMENT_NOT_RECEIVED') {
      setFeedback({ status: 'idle', message: 'paymentNotReceived', transcript })
      return
    }
    if (parsed.intent === 'UNKNOWN') {
      setFeedback({ status: 'error', message: message ?? 'unknown', transcript, editableCommand: parsed.original })
      return
    }
    if (parsed.intent === 'SELECT_WORKSITE' || parsed.intent === 'QUERY_WORKSITE_BALANCE') {
      const selecting = parsed.intent === 'SELECT_WORKSITE'
      if (!selecting && parsed.worksiteId) showSiteBalance(transcript, Boolean(reference), parsed.worksiteId, voice)
      else if (ledger.employers.length) {
        cancelSpeech()
        setFeedback({ status: 'idle', transcript })
        setSiteRequest({ scope: selecting ? 'select' : 'balance', siteId: parsed.worksiteId, message, transcript, voice })
      } else setFeedback({ status: 'error', message: 'chooseEmployer', transcript, editableCommand: parsed.original })
      return
    }
    if (parsed.intent === 'QUERY_TOTAL_BALANCE' || parsed.intent === 'GENERATE_WAGE_REPORT' ||
        parsed.intent === 'PREPARE_PAYMENT_REMINDER') {
      const view = parsed.intent === 'QUERY_TOTAL_BALANCE' ? 'overview' :
        parsed.intent === 'GENERATE_WAGE_REPORT' ? 'statement' : 'reminder'
      const { month } = parsed.parameters
      openTool({ view, siteId: parsed.worksiteId, period: month ? { kind: 'month', month } : undefined }, transcript)
      if (voice && view === 'overview' && !month) {
        speakVoiceAnswer(balanceAnswer(worksiteOverview(ledger).owed, voice.locale, t), voice)
      }
      return
    }
    const draft = draftFromIntent(parsed, ledger)
    if (!draft) return
    if (draft.kind !== 'employer' && !ledger.employers.length) {
      setFeedback({ status: 'error', message: 'chooseEmployer', transcript, editableCommand: parsed.original })
      return
    }
    const next: Editor = parsed.status === 'missing' || parsed.status === 'ambiguous'
      ? { draft, stage: 'edit', error: message ?? 'clarify', missing: parsed.missing, chooseWorksite: parsed.missing.includes('worksite') }
      : reviewDraft(draft, ledger)
    setEditor(next)
    setFeedback({ status: 'awaiting', transcript, editableCommand: parsed.original })
  }

  function editCommand(text: string) {
    setEditor(null)
    setFeedback({ status: 'idle' })
    setCommandEdit(previous => ({ text, version: previous.version + 1 }))
  }

  // --- UNIFIED CLOUD SPEECH FLOW (Direct from Central Mic) ---

  function startCloudRecordingSession() {
    const mimeType = supportedMimeType()
    if (!mimeType) {
      setFeedback({ status: 'error', message: 'cloudFormatError', provider: 'cloud' })
      return
    }

    cancelSpeech()
    speechToText.cancel()
    textToSpeech.prime()
    setFeedback({ status: 'starting', provider: 'cloud' })
    isCloudRecordingActive.current = true
    const generation = cloudGeneration.current
    const trace = speechDebugEnabled() ? cloudSpeechTrace(locale) : undefined

    cloudRecordingRef.current = startCloudRecording(mimeType, {
      started() {
        if (generation !== cloudGeneration.current) return
        setFeedback({ status: 'listening', startedAt: Date.now(), provider: 'cloud' })
      },
      sound(active) {
        if (generation !== cloudGeneration.current) return
        setFeedback(prev => prev.status === 'listening' ? { ...prev, sound: active } : prev)
      },
      tick() {
        // Clock ticks via component RecordingClock
      },
      stopped(blob) {
        if (generation !== cloudGeneration.current) return
        const released = trackCaptureRelease(cloudRecordingRef.current?.released ?? Promise.resolve(false))
        cloudRecordingRef.current = null
        isCloudRecordingActive.current = false
        void processCloudRecording(blob, locale as CloudSpeechLocale, released, trace)
      },
      failed(reason) {
        if (generation !== cloudGeneration.current) return
        cloudRecordingRef.current = null
        isCloudRecordingActive.current = false
        trace?.('error', 'closed', { errorCode: reason === 'emptyAudio' ? 'empty_audio' : reason === 'emptySpeech' ? 'no_speech' : reason,
          uploadAttempted: false, transcriptReturned: false })
        const msg: keyof Messages = reason === 'permission' ? 'cloudPermissionError'
          : reason === 'format' ? 'cloudFormatError'
          : reason === 'emptySpeech' || reason === 'emptyAudio' ? 'emptySpeech'
          : reason === 'interrupted' ? 'speechInterrupted' : 'speechCapture'
        setFeedback({ status: 'error', message: msg, provider: 'cloud' })
      },
    }, trace && ((event, stopReason, detail) => trace(event, event === 'close' ? 'closed' :
      event === 'request' || event === 'stream-acquired' ? 'starting' :
        event === 'recording-stop' || event === 'recorder-stopped' || event === 'audio-finalized' ? 'finishing' : 'listening',
      { stopReason, ...detail })))
  }

  async function processCloudRecording(blob: Blob, language: CloudSpeechLocale, released: Promise<boolean>, trace?: ReturnType<typeof cloudSpeechTrace>) {
    setFeedback({ status: 'processing', provider: 'cloud' })
    const controller = new AbortController()
    uploadAbortRef.current = controller

    let details: UploadDetails | undefined
    const result = await transcribeBlob(blob, language, controller.signal, trace && (metadata => {
      details = metadata
      if (metadata.transcriptReturned === undefined) trace('transcription-requested', 'processing', metadata)
    }))
    if (uploadAbortRef.current !== controller || controller.signal.aborted) {
      trace?.('transcription-cancelled', 'closed', { ...details, transcriptReturned: false })
      return
    }
    uploadAbortRef.current = null
    trace?.(result.status === 'transcript' ? 'transcription-completed' : 'transcription-failed', 'closed', details)

    if (result.status === 'transcript') {
      handleCommand(result.text, { locale: language, released })
    } else {
      const errorKeyMap: Record<string, keyof Messages> = {
        quota: 'cloudQuota', disabled: 'cloudDisabled', timeout: 'cloudTimeout',
        format: 'cloudFormatError', size: 'cloudSizeError', server: 'cloudServerError',
        network: 'cloudNetworkError', empty: 'emptySpeech',
      }
      setFeedback({ status: 'error', message: errorKeyMap[result.code] ?? 'cloudServerError', provider: 'cloud' })
    }
  }

  // --- UNIFIED CENTRAL MICROPHONE HANDLER ---

  function trackCaptureRelease(released: Promise<boolean>) {
    releasingCapture.current = released
    void released.then(() => {
      if (releasingCapture.current === released) releasingCapture.current = null
    })
    return released
  }

  function toggleCentralMicrophone() {
    // 1. If currently listening via either provider, clicking the mic stops recording
    if (cloudRecordingRef.current && isCloudRecordingActive.current) {
      cloudRecordingRef.current.stop()
      return
    }

    if (uploadAbortRef.current) return

    if (recognition.current) {
      recognition.current.stop()
      return
    }

    // 2. Determine routing
    if (useCloud) {
      const consent = getCloudConsent()
      if (consent === false) {
        // User previously declined cloud consent; fallback to typed/manual
        setFeedback({ status: 'error', message: 'cloudDisabled' })
        return
      }
      if (consent === null) {
        // First-use consent required
        cancelSpeech()
        setShowConsentModal(true)
        return
      }
      // Consent already granted -> start cloud recording directly
      startCloudRecordingSession()
      return
    }

    // 3. Native Browser Speech Recognition
    if (locale === 'ml-IN' && malayalamSpeechBlocked) {
      // If browser Malayalam blocked and cloud not available
      return
    }

    cancelSpeech()
    textToSpeech.prime()
    setFeedback({ status: 'starting', provider: 'browser' })
    recognition.current = speechToText.listen(locale, {
      started: () => {
        capturing.current = true
        setFeedback({ status: 'listening', startedAt: Date.now(), provider: 'browser' })
      },
      sound: active => setFeedback(previous => previous.status === 'listening' ? { ...previous, sound: active } : previous),
      processing: () => setFeedback({ status: 'processing', provider: 'browser' }),
      recognized: transcript => {
        const released = trackCaptureRelease(recognition.current?.released ?? Promise.resolve(false))
        recognition.current = null
        capturing.current = false
        handleCommand(transcript, { locale, released })
      },
      failed: message => {
        recognition.current = null
        capturing.current = false
        if (message === 'speechServiceBlocked') {
          setMalayalamSpeechBlocked(true)
          // If cloud speech is available, immediately trigger seamless cloud flow
          if (cloudSpeechAvailable()) {
            const consent = getCloudConsent()
            if (consent === true) {
              startCloudRecordingSession()
              return
            } else if (consent === null) {
              setShowConsentModal(true)
              return
            }
          }
        }
        setFeedback({ status: 'error', message, provider: 'browser' })
      },
    })
  }

  function handleAcceptConsent() {
    setCloudConsent(true)
    setShowConsentModal(false)
    startCloudRecordingSession()
  }

  function handleDeclineConsent() {
    setCloudConsent(false)
    setShowConsentModal(false)
    setFeedback({ status: 'idle' })
  }

  async function confirm() {
    if (!ledger || !editor?.proposal || editor.stage !== 'review' || lock.current) return
    const proposal = withInlineEdits(editor.proposal, editor.draft)
    try {
      validateProposal(ledger, proposal)
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error
      setEditor({ ...editor, error: error.issue })
      return
    }
    lock.current = true
    setSaving(true)
    try {
      setLedger(await ledgerStore.confirm(proposal, proposal.id))
      setLastSavedId(proposal.id)
      setEditor(null)
      setFeedback(previous => ({ status: 'success', message: 'success', transcript: previous.transcript }))
    } catch (error) {
      if (error instanceof LedgerError) {
        try {
          const latest = await ledgerStore.read()
          setLedger(latest)
          const next = reviewDraft(editor.draft, latest)
          setEditor(next.stage === 'conflict' ? next : { draft: editor.draft, stage: 'edit', error: error.issue })
        } catch {
          setEditor({ ...editor, error: 'storage' })
        }
      } else {
        setEditor({ ...editor, error: 'storage' })
      }
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  function closeEditor() {
    setEditor(null)
    setFeedback({ status: 'idle' })
  }

  const employerName = ledger?.employers.find(employer => employer.id === editor?.draft.employerId)?.name ?? ''

  const balanceReplay = voiceBalance && <BalanceReplay t={t}
    status={playback?.area === 'answer' ? playback.message : undefined}
    onSpeak={() => playAnswer(voiceBalance, 'answer', true, releasingCapture.current ?? undefined)} />

  return <>
    <AppHeader locale={locale} t={t} onLanguage={changeLanguage} />
    <main className="shell main-content">
      <h1>{t.ledger}</h1>
      {!ledger && <div className={`notice ${loadingFailed ? 'error' : ''}`} role="status">
        {loadingFailed ? t.storage : t.loading}
        {loadingFailed && <button className="button" type="button" onClick={() => {
          setLoadingFailed(false)
          void ledgerStore.read().then(data => { setLedger(data); setGuide(shouldShowGuide(data)) }, () => setLoadingFailed(true))
        }}>{t.retry}</button>}
      </div>}
      <VoicePanel key={commandEdit.version} initialCommand={commandEdit.text} onEditCommand={editCommand}
        t={t} examples={language.examples} feedback={feedback} ready={Boolean(ledger) && !saving}
        available={speechToText.available() || useCloud}
        micBlocked={locale === 'ml-IN' && malayalamSpeechBlocked && !useCloud}
        onMic={toggleCentralMicrophone}
        onCancel={() => { cancelSpeech(); setFeedback({ status: 'idle' }) }}
        onCommand={handleCommand}
        balanceReplay={voiceBalance?.scope === 'site' && feedback.reply ? balanceReplay : undefined}
        tourLabel={ledger && tourIndex === null ? onboarding(locale).restart : undefined} onTour={startTour}
        showConsent={showConsentModal}
        onAcceptConsent={handleAcceptConsent}
        onDeclineConsent={handleDeclineConsent}
        isCloudActive={useCloud} />
      {speechDebugEnabled() && <SpeechDiagnostics locale={locale} />}
      {guide && ledger && <VoiceGuide w={w} locale={locale} onStart={startTour} onDismiss={() => dismissGuide('skipped')} />}
      {ledger && <div className="workspace">
        <div className="wage-summary">
          <EmployerCard t={t} locale={locale} ledger={ledger} ready={!saving} onSelect={id => void selectEmployer(id)}
            onAdd={() => openManual('employer')} />
          <WageBalance t={t} locale={locale} ledger={ledger} employerId={ledger.activeId} playback={playback?.area === 'card' ? playback.message : undefined}
            onSpeak={readCurrentWorksite} />
        </div>
        <div className="activity-column">
          <ManualActions t={t} ready={Boolean(ledger.activeId) && !saving} onAction={openManual} />
          <TransactionList t={t} locale={locale} ledger={ledger} lastSavedId={lastSavedId} />
        </div>
      </div>}
      {ledger && <section className="wage-tools" aria-labelledby="wage-tools">
        <h2 id="wage-tools">{w.tools}</h2>
        <div className="tool-links">
          {([
            { view: 'statement', Icon: FileText }, { view: 'reminder', Icon: MessageSquareText },
            { view: 'overview', Icon: LayoutList }, { view: 'backup', Icon: DatabaseBackup },
          ] as const).map(({ view, Icon }) => <button key={view} type="button" className="button"
            data-tour-target={view === 'overview' ? 'reports' : undefined}
            disabled={saving} onClick={() => openTool(view === 'backup' ? { view } : { view, siteId: ledger.activeId ?? undefined })}>
            <Icon size={18} aria-hidden="true" /><span>{w[view]}</span>
          </button>)}
        </div>
      </section>}
      <LocalFooter t={t} />
    </main>
    {tourIndex !== null && !editor && !tool && !siteRequest &&
      <GuidedTour index={tourIndex} locale={locale} example={language.examples[0]} t={t} playback={tourPlayback}
        busy={feedback.status === 'starting' || feedback.status === 'listening' || feedback.status === 'processing'}
        onReplay={() => playTour(tourIndex, locale)} onMove={moveTour} onExit={dismissGuide} />}
    <EntryDialog editor={editor}
      tourNote={tourIndex !== null && ['mic', 'review'].includes(tourSteps[tourIndex]) ? onboarding(locale).reviewNote : undefined} t={t} locale={locale} employerName={employerName} employers={ledger?.employers ?? []}
      transcript={feedback.transcript} saving={saving}
      onRetry={feedback.editableCommand ? () => editCommand(feedback.editableCommand!) : undefined}
      onChange={patch => setEditor(previous => previous && { ...previous, draft: { ...previous.draft, ...patch }, error: undefined })}
      onReview={replace => {
        if (!editor || !ledger) return
        const correction = editor.existing?.date === editor.draft.date ? editor.existing : undefined
        setEditor(reviewDraft(editor.draft, ledger, replace || editor.stage === 'edit' ? correction : undefined))
      }}
      onEdit={() => setEditor(previous => previous && {
        draft: previous.draft, stage: 'edit', existing: previous.stage === 'review' ? previous.existing : undefined,
      })}
      onClose={closeEditor} onConfirm={() => void confirm()} />
    {siteRequest && ledger && <ToolDialog title={siteRequest.scope === 'select' ? t.switchWorksite : t.worksite}
      closeLabel={t.closeDialog} onClose={() => setSiteRequest(undefined)}>
      <WorksiteChoice scope={siteRequest.scope} siteId={siteRequest.siteId}
        message={siteRequest.message && t[siteRequest.message]} employers={ledger.employers} locale={locale} t={t}
        onCancel={() => setSiteRequest(undefined)} onChoose={id => {
          setSiteRequest(undefined)
          if (siteRequest.scope === 'select') void selectEmployer(id)
          else showSiteBalance(siteRequest.transcript, true, id, siteRequest.voice)
        }} />
    </ToolDialog>}
    {tool && ledger && <ToolDialog title={w[tool.view]} closeLabel={t.closeDialog} busy={saving} onClose={() => { stopBalanceAudio(); setVoiceBalance(undefined); setTool(undefined) }}>
      {feedback.transcript && <p className="dialog-transcript"><span>{t.heard}</span>{feedback.transcript}</p>}
      {tool.view === 'overview' && voiceBalance?.scope === 'total' && balanceReplay}
      {tool.view === 'backup' ? <BackupPanel locale={locale} t={t} w={w} saving={saving}
        onRead={ledgerStore.read} onRestore={restoreBackup} /> :
        <WageReports key={`${tool.view}:${tool.siteId ?? ''}`} view={tool} ledger={ledger} locale={locale}
          onStatement={(siteId, period) => { stopBalanceAudio(); setVoiceBalance(undefined); setTool({ view: 'statement', siteId, period }) }} />}
    </ToolDialog>}
  </>
}
