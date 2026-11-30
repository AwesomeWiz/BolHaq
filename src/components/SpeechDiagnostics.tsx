import { useSyncExternalStore } from 'react'
import type { Locale } from '../locales'
import { recognitionSupport } from '../services/speech'
import { clearSpeechDiagnostics, speechDiagnosticSnapshot, subscribeSpeechDiagnostics } from '../services/speechDiagnostics'

export function SpeechDiagnostics({ locale }: { locale: Locale }) {
  const entries = useSyncExternalStore(subscribeSpeechDiagnostics, speechDiagnosticSnapshot)
  return <details className="panel speech-diagnostics" open>
    <summary>Speech diagnostics</summary>
    <p>Interface {locale} · Recognition API {recognitionSupport()} · {window.isSecureContext ? 'Secure context' : 'Insecure context'}</p>
    <p>Event metadata is kept in memory until the page reloads. Use test phrases.</p>
    <button className="button" type="button" onClick={clearSpeechDiagnostics}>Clear diagnostics</button>
    <pre tabIndex={0} aria-label="Speech event log">{entries.map(entry => {
      const result = entry.transcriptReturned === undefined ? '' : ` · transcript returned ${entry.transcriptReturned ? 'yes' : 'no'}`
      const error = entry.errorCode ? ` · ${entry.errorCode}${entry.errorMessage ? ` · ${entry.errorMessage}` : ''}` : ''
      const metadata = [
        entry.mimeType,
        entry.blobSize === undefined ? undefined : `${entry.blobSize} bytes`,
        entry.durationMs === undefined ? undefined : `${entry.durationMs} ms captured`,
        entry.uploadAttempted === undefined ? undefined : `upload attempted ${entry.uploadAttempted ? 'yes' : 'no'}`,
        entry.httpStatus === undefined ? undefined : `HTTP ${entry.httpStatus}`,
        entry.upstreamStatus === undefined ? undefined : `Sarvam HTTP ${entry.upstreamStatus}`,
      ].filter(item => item !== undefined).map(item => ` · ${item}`).join('')
      return `${entry.time} #${entry.session} ${entry.event} · ${entry.phase} · UI ${entry.interfaceLocale} → ${entry.requestedLocale} · ${entry.api}${entry.stopReason ? ` · ${entry.stopReason}` : ''}${metadata}${result}${error}`
    }).join('\n')}</pre>
  </details>
}
