// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../App'
import type { Locale } from '../locales'
import { en } from '../locales/en'
import { hi } from '../locales/hi'
import { ml } from '../locales/ml'
import { onboarding } from '../locales/onboarding'
import { wageTools } from '../locales/wageTools'
import { textToSpeech } from '../services/readAloud'
import { ledgerStore } from '../services/storage'
import { reportLedger } from './fixtures/reportLedger'

const balanceQuery = 'How much money am I owed?'
const reply = 'Outstanding wages: ₹2,500.'
const narration = 'You have 2500 rupees pending at ABC Construction.'

class Recognition {
  static current: Recognition
  onstart?: () => void
  onaudioend?: () => void
  onend?: () => void
  onerror?: (error: { error: string }) => void
  onresult?: (event: { results: { transcript: string }[][] }) => void
  start() { Recognition.current = this; this.onstart?.() }
  stop() {}
  abort = vi.fn()
}

function setup(locale: Locale = 'en-IN', active = 'a', settled = false) {
  const fixture = reportLedger()
  const ledger = { ...fixture, activeId: active, payments: fixture.payments.filter(payment => settled || payment.id !== 'a-settled') }
  localStorage.setItem('bolhaq-language', locale)
  vi.stubGlobal('SpeechRecognition', Recognition)
  vi.spyOn(ledgerStore, 'read').mockResolvedValue(ledger)
  const confirm = vi.spyOn(ledgerStore, 'confirm')
  const select = vi.spyOn(ledgerStore, 'select')
  const speak = vi.spyOn(textToSpeech, 'speak').mockResolvedValue('spoken')
  const user = userEvent.setup()
  const app = render(<App />)
  return { app, user, confirm, select, speak, ledger }
}

async function startBrowser(user: ReturnType<typeof userEvent.setup>, label = en.tap) {
  await user.click(await screen.findByRole('button', { name: label }))
  return Recognition.current
}

function result(browser: Recognition, transcript = balanceQuery) {
  act(() => browser.onresult?.({ results: [[{ transcript }]] }))
}

beforeEach(() => {
  localStorage.clear()
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  }
})

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('renders the recognized balance immediately and speaks English once after the browser session ends', async () => {
  const { user, speak, confirm, select, ledger } = setup()
  expect(speak).not.toHaveBeenCalled()
  for (let count = 1; count <= 2; count++) {
    const browser = await startBrowser(user)
    const emit = browser.onresult
    result(browser)
    expect(screen.getByText(reply)).toBeTruthy()
    expect(speak).toHaveBeenCalledTimes(count - 1)
    act(() => browser.onaudioend?.())
    expect(speak).toHaveBeenCalledTimes(count - 1)
    await act(async () => browser.onend?.())
    act(() => emit?.({ results: [[{ transcript: balanceQuery }]] }))
    expect(speak).toHaveBeenCalledTimes(count)
    expect(speak).toHaveBeenLastCalledWith(narration, 'en-IN')
  }
  expect(confirm).not.toHaveBeenCalled()
  expect(select).not.toHaveBeenCalled()
  expect(await ledgerStore.read()).toBe(ledger)
})

it('keeps typed balance and manual navigation quiet while preserving the balance-card speaker', async () => {
  const { user, speak } = setup()
  await user.click(await screen.findByRole('button', { name: en.type }))
  await user.type(screen.getByRole('textbox', { name: en.type }), balanceQuery)
  await user.click(screen.getByRole('button', { name: en.send }))
  expect(screen.getByText(reply)).toBeTruthy()
  expect(speak).not.toHaveBeenCalled()
  const tools = wageTools('en-IN')
  await user.click(screen.getByRole('button', { name: tools.overview }))
  expect(screen.getByRole('dialog', { name: tools.overview })).toBeTruthy()
  expect(speak).not.toHaveBeenCalled()
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.closeDialog }))
  await user.click(screen.getByRole('button', { name: en.speakBalance }))
  expect(speak).toHaveBeenCalledExactlyOnceWith(narration, 'en-IN')
})

it('speaks a named settled site and keeps the selected worksite unchanged', async () => {
  const { user, speak, select, confirm } = setup('en-IN', 'b', true)
  const browser = await startBrowser(user)
  result(browser, 'How much is pending at ABC Construction?')
  await act(async () => browser.onend?.())
  expect(speak).toHaveBeenCalledExactlyOnceWith('You have no pending wages at ABC Construction.', 'en-IN')
  expect(screen.getByText('ABC Construction · No wages are outstanding.')).toBeTruthy()
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: en.worksite }).value).toBe('b')
  expect(confirm).not.toHaveBeenCalled()
  expect(select).not.toHaveBeenCalled()
})

it('speaks the aggregate owed amount without netting the advances, and skips month-only earnings queries', async () => {
  const { user, speak, confirm } = setup('en-IN', 'b')
  let browser = await startBrowser(user)
  result(browser, 'Show my total pending wages.')
  await act(async () => browser.onend?.())
  const overview = within(screen.getByRole('dialog', { name: wageTools('en-IN').overview }))
  expect(overview.getByRole('button', { name: en.hearBalance })).toBeTruthy()
  expect(speak).toHaveBeenCalledExactlyOnceWith('You have 2500 rupees pending across all worksites.', 'en-IN')
  await user.click(overview.getByRole('button', { name: en.closeDialog }))
  browser = await startBrowser(user)
  result(browser, 'How much did I earn this month?')
  await act(async () => browser.onend?.())
  expect(screen.getByRole('dialog', { name: wageTools('en-IN').overview })).toBeTruthy()
  expect(speak).toHaveBeenCalledOnce()
  expect(confirm).not.toHaveBeenCalled()
})

it('discards a final balance when the language changes before release and stays silent on recognition failures', async () => {
  const { user, speak } = setup()
  const browser = await startBrowser(user)
  result(browser)
  const end = browser.onend
  await user.click(screen.getByRole('button', { name: 'Language: English' }))
  await user.click(screen.getByRole('option', { name: 'हिंदी' }))
  await act(async () => end?.())
  expect(browser.abort).toHaveBeenCalledOnce()
  const next = await startBrowser(user, hi.tap)
  act(() => next.onerror?.({ error: 'no-speech' }))
  expect(screen.getByText(hi.emptySpeech)).toBeTruthy()
  expect(speak).not.toHaveBeenCalled()
})

it('keeps unrelated recognized payment commands silent', async () => {
  const { user, speak, confirm } = setup()
  const browser = await startBrowser(user)
  result(browser, 'I received Rs 300')
  await act(async () => browser.onend?.())
  expect(screen.getByRole('dialog', { name: en.payment })).toBeTruthy()
  expect(speak).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
})

function cloud(transcript: string) {
  localStorage.setItem('bolhaq-cloud-speech-consent', 'granted')
  const track = { stop: vi.fn() }
  let closeContext!: () => void
  const release = new Promise<void>(resolve => { closeContext = resolve })
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (iPhone)', platform: 'iPhone',
    mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] }) },
  })
  vi.stubGlobal('AudioContext', class {
    state = 'running'
    close = () => release
  })
  vi.stubGlobal('MediaRecorder', class {
    static isTypeSupported = () => true
    state = 'inactive'
    mimeType = 'audio/mp4'
    onstart?: () => void
    onstop?: () => void
    ondataavailable?: (event: { data: Blob }) => void
    start() { this.state = 'recording'; this.onstart?.() }
    stop() {
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/mp4' }) })
      this.onstop?.()
    }
  })
  const play = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const players: { pause(): void; onended: (() => void) | null; url: string }[] = []
  vi.stubGlobal('Audio', class {
    pause = vi.fn()
    onended = null
    onerror = null
    play = play
    constructor(public url: string) { players.push(this) }
  })
  const revoke = vi.fn()
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(() => 'blob:balance-test'), revokeObjectURL: revoke,
  }))
  const tts = vi.fn<typeof fetch>().mockImplementation(async () => new Response(new Blob(['answer'], { type: 'audio/mpeg' })))
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation((input, init) =>
    input === '/api/speech/transcribe' ? Promise.resolve(Response.json({ transcript })) : tts(input, init),
  ))
  return { tts, play, players, track, closeContext, revoke }
}

it.each([
  ['hi-IN', hi, 'मेरे कितने पैसे बाकी हैं?', 'ABC Construction में आपके 2500 रुपये बाकी हैं।'],
  ['ml-IN', ml, 'എനിക്ക് ഇനി എത്ര രൂപ കിട്ടാനുണ്ട്?', 'ABC Construction എന്ന ജോലിസ്ഥലത്ത് നിങ്ങൾക്ക് 2500 രൂപ കൂലി കിട്ടാനുണ്ട്.'],
] as const)('reuses the matching %s Bulbul path after tracks and AudioContext are released', async (locale, t, query, text) => {
  const audio = cloud(query)
  const { user, speak, confirm, app } = setup(locale)
  speak.mockResolvedValue('unavailable')
  await startBrowser(user, t.tap)
  await user.click(await screen.findByRole('button', { name: t.stop }))
  expect(await screen.findByText(t.balanceReply.replace('{amount}', '₹2,500'))).toBeTruthy()
  expect(audio.track.stop).toHaveBeenCalledOnce()
  expect(audio.tts).not.toHaveBeenCalled()
  await act(async () => audio.closeContext())
  await waitFor(() => expect(audio.play).toHaveBeenCalledOnce())
  expect(speak).toHaveBeenCalledExactlyOnceWith(text, locale)
  expect(JSON.parse(String(audio.tts.mock.calls[0][1]?.body))).toEqual({
    locale, paise: 250_000, balanceType: 'outstanding',
  })
  await startBrowser(user, t.tap)
  expect(audio.players[0].pause).toHaveBeenCalledOnce()
  expect(audio.revoke).toHaveBeenCalledOnce()
  expect(confirm).not.toHaveBeenCalled()
  app.unmount()
})

it('discards an in-flight Bulbul response when the language changes, even if the request resolves later', async () => {
  const audio = cloud('എനിക്ക് ഇനി എത്ര രൂപ കിട്ടാനുണ്ട്?')
  let deliver!: (response: Response) => void
  audio.tts.mockImplementationOnce(() => new Promise(resolve => { deliver = resolve }))
  const { user, speak } = setup('ml-IN')
  speak.mockResolvedValue('unavailable')
  audio.closeContext()
  await startBrowser(user, ml.tap)
  await user.click(await screen.findByRole('button', { name: ml.stop }))
  await waitFor(() => expect(audio.tts).toHaveBeenCalledOnce())
  const signal = audio.tts.mock.calls[0][1]?.signal
  await user.click(screen.getByRole('button', { name: /മലയാളം/ }))
  await user.click(screen.getByRole('option', { name: 'English' }))
  expect(signal?.aborted).toBe(true)
  await act(async () => deliver(new Response(new Blob(['late audio'], { type: 'audio/mpeg' }))))
  expect(audio.play).not.toHaveBeenCalled()
  expect(audio.revoke).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: en.hearBalance })).toBeNull()
})

it('replays a cloud clip blocked by iOS autoplay in one tap without another provider request', async () => {
  const audio = cloud('എനിക്ക് ഇനി എത്ര രൂപ കിട്ടാനുണ്ട്?')
  audio.play.mockRejectedValueOnce(new DOMException('User activation required', 'NotAllowedError'))
  const { user, speak } = setup('ml-IN')
  speak.mockResolvedValue('unavailable')
  audio.closeContext()
  await startBrowser(user, ml.tap)
  await user.click(await screen.findByRole('button', { name: ml.stop }))
  expect(await screen.findByText(ml.tapToHearBalance)).toBeTruthy()
  expect(screen.getByText(ml.balanceReply.replace('{amount}', '₹2,500'))).toBeTruthy()
  expect(audio.revoke).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: ml.hearBalance }))
  expect(audio.tts).toHaveBeenCalledOnce()
  expect(audio.play).toHaveBeenCalledTimes(2)
  expect(audio.players.map(player => player.url)).toEqual(['blob:balance-test', 'blob:balance-test'])
  await act(async () => audio.players[1].onended?.())
  expect(audio.revoke).toHaveBeenCalledOnce()
})

it('keeps the displayed balance when TTS fails and cancels a manual cloud retry when the tour starts', async () => {
  const audio = cloud('എനിക്ക് ഇനി എത്ര രൂപ കിട്ടാനുണ്ട്?')
  audio.tts.mockResolvedValueOnce(new Response(null, { status: 503 }))
  const { user, speak, confirm } = setup('ml-IN')
  speak.mockResolvedValue('unavailable')
  audio.closeContext()
  await startBrowser(user, ml.tap)
  await user.click(await screen.findByRole('button', { name: ml.stop }))
  expect(await screen.findByText(ml.cloudTtsError)).toBeTruthy()
  expect(screen.getByText(ml.balanceReply.replace('{amount}', '₹2,500'))).toBeTruthy()
  await user.click(screen.getByRole('button', { name: ml.hearBalance }))
  await waitFor(() => expect(audio.play).toHaveBeenCalledOnce())
  await user.click(screen.getByRole('button', { name: ml.examples }))
  await user.click(screen.getByRole('button', { name: onboarding('ml-IN').restart }))
  expect(audio.players[0].pause).toHaveBeenCalledOnce()
  expect(confirm).not.toHaveBeenCalled()
})
