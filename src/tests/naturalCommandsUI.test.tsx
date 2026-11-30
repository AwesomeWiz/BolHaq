// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../App'
import { applyConfirmed } from '../domain/ledger'
import { dateLabel, languages } from '../locales'
import type { Locale } from '../locales'
import { en } from '../locales/en'
import { wageTools } from '../locales/wageTools'
import { ledgerStore } from '../services/storage'
import { clearSpeechDiagnostics } from '../services/speechDiagnostics'
import { reportLedger } from './fixtures/reportLedger'
import { attendance, contractorPayment, noPayment } from './fixtures/naturalCommandHotfix'

const today = '2026-11-27'
const yesterday = '2026-11-26'
const messages = (locale: Locale) => languages.find(language => language.code === locale)!.messages

function setup(locale: Locale = 'en-IN', duplicate = false, withKottayam = false, outstanding = false) {
  let data = reportLedger()
  if (outstanding) data = { ...data, payments: data.payments.filter(payment => payment.id !== 'b-advance') }
  if (withKottayam) data = { ...applyConfirmed(data, {
    kind: 'employer', id: 'ktm', name: 'കോട്ടയം സൈറ്റ്', rate: 80_000, description: '',
  }, 'ktm'), activeId: data.activeId }
  if (duplicate) data = { ...data, employers: [
    ...data.employers, { ...data.employers[1], id: 'b2', description: 'Night shift' },
  ] }
  localStorage.setItem('bolhaq-language', locale)
  vi.spyOn(ledgerStore, 'read').mockImplementation(async () => data)
  const confirm = vi.spyOn(ledgerStore, 'confirm').mockImplementation(async (proposal, id) => {
    data = applyConfirmed(data, proposal, id)
    return data
  })
  const select = vi.spyOn(ledgerStore, 'select').mockImplementation(async id => {
    data = { ...data, activeId: id }
    return data
  })
  const user = userEvent.setup()
  const t = messages(locale)
  render(<App />)
  return { user, t, confirm, select, read: () => data }
}

function fakeRecognition() {
  class Recognition {
    static current?: Recognition
    onstart?: () => void
    onerror?: (reason: { error: string }) => void
    onresult?: (event: { results: { transcript: string }[][] }) => void
    start() { Recognition.current = this; this.onstart?.() }
  }
  vi.stubGlobal('SpeechRecognition', Recognition)
  return Object.assign((transcript: string) => act(() => Recognition.current?.onresult?.({ results: [[{ transcript }]] })), {
    fail: (error: string) => act(() => Recognition.current?.onerror?.({ error })),
  })
}

async function typeCommand(user: ReturnType<typeof userEvent.setup>, command: string, t = en) {
  if (!screen.queryByRole('textbox', { name: t.type })) await user.click(await screen.findByRole('button', { name: t.type }))
  const input = screen.getByRole('textbox', { name: t.type })
  await user.clear(input)
  await user.type(input, command)
  await user.click(screen.getByRole('button', { name: t.send }))
}

beforeEach(() => {
  vi.setSystemTime(new Date(2026, 10, 27, 12))
  localStorage.clear()
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  }
})

afterEach(() => {
  cleanup()
  clearSpeechDiagnostics()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

for (const source of ['typed', 'speech'] as const) {
  it.each([
    ['ml-IN', attendance, 'work', 'days', '1', today],
    ['hi-IN', contractorPayment, 'payment', 'amount', '500', yesterday],
  ] as const)('prepares %s attendance or payment through ' + source + ' for %s', async (locale, text, kind, field, value, date) => {
    const emit = fakeRecognition()
    const { user, t, confirm, select } = setup(locale)
    if (source === 'typed') await typeCommand(user, text, t)
    else {
      await user.click(await screen.findByRole('button', { name: t.tap }))
      emit(text)
    }
    const dialog = within(screen.getByRole('dialog', { name: t[kind] }))
    expect(dialog.getByRole<HTMLInputElement>('textbox', { name: t[field] }).value).toBe(value)
    expect(dialog.getByText(dateLabel(date, locale))).toBeTruthy()
    expect(dialog.getByText('कलूर Site')).toBeTruthy()
    expect(dialog.getByRole('button', { name: t.confirm })).toBeTruthy()
    expect(confirm).not.toHaveBeenCalled()
    await user.click(dialog.getByRole('button', { name: t.cancel }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(confirm).not.toHaveBeenCalled()
    expect(select).not.toHaveBeenCalled()
  })
  it.each(noPayment)('acknowledges %s non-payment through ' + source + ' for %s', async (locale, text) => {
    const emit = fakeRecognition()
    const { user, t, confirm, select, read } = setup(locale)
    const before = read()
    if (source === 'typed') await typeCommand(user, text, t)
    else {
      await user.click(await screen.findByRole('button', { name: t.tap }))
      emit(text)
    }
    expect(screen.getByText(t.paymentNotReceived)).toBeTruthy()
    expect(screen.queryByText(t.clarifyPaymentState)).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(confirm).not.toHaveBeenCalled()
    expect(select).not.toHaveBeenCalled()
    expect(read()).toEqual(before)
  })
}

it('previews a typed payment for a different worksite and date, and changes records only on confirmation', async () => {
  const { user, confirm, select, read } = setup()
  await typeCommand(user, 'ABC Construction paid me 1500 yesterday.')
  let dialog = within(await screen.findByRole('dialog', { name: en.payment }))
  expect(dialog.getByRole<HTMLInputElement>('textbox', { name: en.amount }).value).toBe('1500')
  expect(dialog.getByText('ABC Construction')).toBeTruthy()
  expect(dialog.getByText(dateLabel(yesterday, 'en-IN'))).toBeTruthy()
  await user.click(dialog.getByRole('button', { name: en.cancel }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(confirm).not.toHaveBeenCalled()
  await typeCommand(user, 'ABC Construction paid me 1500 yesterday.')
  dialog = within(await screen.findByRole('dialog', { name: en.payment }))
  await user.click(dialog.getByRole('button', { name: en.confirm }))
  expect(confirm.mock.calls[0][0]).toMatchObject({ kind: 'payment', amount: 150_000, date: yesterday, employerId: 'a' })
  expect(select).not.toHaveBeenCalled()
  expect(read().activeId).toBe('b')
})

it.each([
  ['hi-IN', 'मुझे कल दो हजार रुपये मिले।'],
  ['ml-IN', 'ഇന്നലെ എനിക്ക് രണ്ടായിരം രൂപ കിട്ടി.'],
] as const)('prefills a dated speech result in %s', async (locale, transcript) => {
  const emit = fakeRecognition()
  const { user, t, confirm } = setup(locale)
  await user.click(await screen.findByRole('button', { name: t.tap }))
  emit(transcript)
  const dialog = within(screen.getByRole('dialog', { name: t.payment }))
  expect(dialog.getByRole<HTMLInputElement>('textbox', { name: t.amount }).value).toBe('2000')
  expect(dialog.getByText(dateLabel(yesterday, locale))).toBeTruthy()
  expect(dialog.getByText(transcript)).toBeTruthy()
  expect(confirm).not.toHaveBeenCalled()
})

it('lets the worker edit a recognized ambiguous command and retry without making a write', async () => {
  const emit = fakeRecognition()
  const { user, confirm } = setup()
  await user.click(await screen.findByRole('button', { name: en.tap }))
  emit('They paid me 600 or 700.')
  const dialog = within(screen.getByRole('dialog', { name: en.payment }))
  expect(dialog.getByRole<HTMLInputElement>('textbox', { name: en.amount }).value).toBe('')
  expect(dialog.queryByRole('button', { name: en.confirm })).toBeNull()
  await user.click(dialog.getByRole('button', { name: en.editCommand }))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.type }).value).toBe('They paid me 600 or 700.')
  await typeCommand(user, 'They paid me 700.')
  const reviewed = within(screen.getByRole('dialog', { name: en.payment }))
  expect(reviewed.getByRole<HTMLInputElement>('textbox', { name: en.amount }).value).toBe('700')
  expect(reviewed.getByText(dateLabel(today, 'en-IN'))).toBeTruthy()
  expect(confirm).not.toHaveBeenCalled()
})

it('stops ambiguous named payments at the worksite chooser and requires review before confirmation', async () => {
  const { user, confirm } = setup('en-IN', true)
  await typeCommand(user, 'कलूर Site paid me 500.')
  const dialog = within(screen.getByRole('dialog', { name: en.payment }))
  expect(dialog.getByText(en.clarifyDuplicateWorksite)).toBeTruthy()
  expect(dialog.queryByRole('button', { name: en.confirm })).toBeNull()
  const choice = dialog.getByRole<HTMLSelectElement>('combobox', { name: en.worksite })
  expect(choice.value).toBe('')
  await user.selectOptions(choice, 'b')
  await user.click(dialog.getByRole('button', { name: en.review }))
  expect(dialog.getByText('कलूर Site')).toBeTruthy()
  expect(dialog.getByRole('button', { name: en.confirm })).toBeTruthy()
  expect(confirm).not.toHaveBeenCalled()
})

it('switches via voice only after the worker accepts the resolved worksite', async () => {
  const emit = fakeRecognition()
  const { user, confirm, select } = setup()
  await user.click(await screen.findByRole('button', { name: en.tap }))
  emit('Switch to ABC Construction.')
  const dialog = within(screen.getByRole('dialog', { name: en.switchWorksite }))
  expect(dialog.getByRole<HTMLSelectElement>('combobox', { name: en.worksite }).value).toBe('a')
  expect(select).not.toHaveBeenCalled()
  await user.click(dialog.getByRole('button', { name: en.switchWorksite }))
  expect(select).toHaveBeenCalledExactlyOnceWith('a')
  expect(confirm).not.toHaveBeenCalled()
})

it.each([
  ['en-IN', 'I did not receive 2000 rupees.'],
  ['hi-IN', 'मुझे दो हजार रुपये नहीं मिले।'],
  ['ml-IN', 'എനിക്ക് രണ്ടായിരം രൂപ കിട്ടിയില്ല.'],
] as const)('does not create a received-payment draft from negated speech in %s', async (locale, transcript) => {
  const emit = fakeRecognition()
  const { user, t, confirm } = setup(locale)
  await user.click(await screen.findByRole('button', { name: t.tap }))
  emit(transcript)
  expect(screen.getByText(t.paymentNotReceived)).toBeTruthy()
  expect(screen.queryByText(t.clarifyPaymentState)).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(confirm).not.toHaveBeenCalled()
})

function fakeCloud(userAgent = 'Android Chrome', mimeType = 'audio/webm') {
  class Recorder {
    static isTypeSupported = () => true
    state = 'inactive'
    mimeType = mimeType
    onstart?: () => void
    onstop?: () => void
    ondataavailable?: (event: { data: Blob }) => void
    start() { this.state = 'recording'; this.onstart?.() }
    stop() {
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob(['sample'], { type: mimeType }) })
      this.onstop?.()
    }
  }
  vi.stubGlobal('MediaRecorder', Recorder)
  vi.stubGlobal('navigator', {
    userAgent, platform: userAgent.includes('iPhone') ? 'iPhone' : 'Linux armv8l',
    mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
  })
  localStorage.setItem('bolhaq-cloud-speech-consent', 'granted')
  const upload = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', upload)
  return upload
}

const reminder = 'ബാക്കി കൂലി ചോദിക്കാൻ ഒരു മെസ്സേജ് തയ്യാറാക്കു.'
const halfDay = 'ഇന്നലെ കോട്ടയം സൈറ്റിൽ അര ദിവസം ജോലി ചെയ്തു.'

for (const source of ['typed', 'browser', 'cloud'] as const) {
  it(`opens the Malayalam reminder via ${source} without writing or switching sites`, async () => {
    const emit = fakeRecognition()
    const upload = source === 'cloud' ? fakeCloud() : undefined
    upload?.mockResolvedValue(Response.json({ transcript: reminder }))
    const { user, t, confirm, select } = setup('ml-IN', false, false, true)
    const w = wageTools('ml-IN')
    if (source === 'typed') await typeCommand(user, reminder, t)
    else {
      await user.click(await screen.findByRole('button', { name: t.tap }))
      if (source === 'browser') emit(reminder)
      else {
        emit.fail('service-not-allowed')
        await user.click(await screen.findByRole('button', { name: t.stop }))
      }
    }
    const dialog = within(await screen.findByRole('dialog', { name: w.reminder }))
    if (source !== 'typed') expect(dialog.getByText(reminder)).toBeTruthy()
    const preview = dialog.getByRole<HTMLTextAreaElement>('textbox', { name: w.messagePreview })
    expect(preview.value).toContain('कलूर Site')
    expect(preview.value).toMatch(/[\u0d00-\u0d7f]/u)
    await user.click(dialog.getByRole('button', { name: t.closeDialog }))
    expect(confirm).not.toHaveBeenCalled()
    expect(select).not.toHaveBeenCalled()
    if (upload) expect(upload).toHaveBeenCalledOnce()
  })
}

it.each(['add work site ABC construction at 200 rupees per day', 'add worksite ABC construction at 200 rs per day'])(
  'prefills editable worksite confirmation from browser transcript %s', async original => {
    const emit = fakeRecognition()
    const { user, confirm } = setup()
    await user.click(await screen.findByRole('button', { name: en.tap }))
    emit(original)
    const review = within(await screen.findByRole('dialog', { name: en.addEmployer }))
    expect(review.getByRole<HTMLInputElement>('textbox', { name: en.name }).value).toBe('ABC construction')
    expect(review.getByRole<HTMLInputElement>('textbox', { name: en.wageInput }).value).toBe('200')
    expect(review.getByText(original)).toBeTruthy()
    await user.click(review.getByRole('button', { name: en.cancel }))
    expect(confirm).not.toHaveBeenCalled()
  },
)

it.each(['typed', 'browser'] as const)('prefills the exact dated Hindi payment via %s', async source => {
  const emit = fakeRecognition()
  const original = 'मुझे कल 500 रुपये मिले'
  const { user, t, confirm } = setup('hi-IN')
  if (source === 'typed') await typeCommand(user, original, t)
  else {
    await user.click(await screen.findByRole('button', { name: t.tap }))
    emit(original)
  }
  const review = within(await screen.findByRole('dialog', { name: t.payment }))
  expect(review.getByRole<HTMLInputElement>('textbox', { name: t.amount }).value).toBe('500')
  expect(review.getByText(dateLabel(yesterday, 'hi-IN'))).toBeTruthy()
  expect(review.getByText('कलूर Site')).toBeTruthy()
  if (source === 'browser') expect(review.getByText(original)).toBeTruthy()
  await user.click(review.getByRole('button', { name: t.cancel }))
  expect(confirm).not.toHaveBeenCalled()
})

it('prefills a whole-day count and named Malayalam worksite in the same dialog', async () => {
  const emit = fakeRecognition()
  const original = 'ഇന്നലെ കോട്ടയം സൈറ്റിൽ രണ്ട് ദിവസം ജോലി ചെയ്തു.'
  const { user, t, confirm } = setup('ml-IN', false, true)
  await user.click(await screen.findByRole('button', { name: t.tap }))
  emit(original)
  const review = within(await screen.findByRole('dialog', { name: t.work }))
  expect(review.getByRole<HTMLInputElement>('textbox', { name: t.days }).value).toBe('2')
  expect(review.getByText(original)).toBeTruthy()
  expect(review.getByText('കോട്ടയം സൈറ്റ്')).toBeTruthy()
  expect(review.getByText(dateLabel(yesterday, 'ml-IN'))).toBeTruthy()
  await user.click(review.getByRole('button', { name: t.cancel }))
  expect(confirm).not.toHaveBeenCalled()
})

it('prefills date and named site after switching to Malayalam and gives an editable whole-day clarification', async () => {
  const emit = fakeRecognition()
  const { user, confirm } = setup('en-IN', false, true)
  const t = messages('ml-IN')
  await user.click(await screen.findByRole('button', { name: 'Language: English' }))
  await user.click(screen.getByRole('option', { name: 'മലയാളം' }))
  await user.click(screen.getByRole('button', { name: t.tap }))
  emit(halfDay)
  const dialog = screen.getByRole('dialog', { name: t.work })
  const review = within(dialog)
  expect(review.getByText(halfDay)).toBeTruthy()
  expect(review.getByText(t.clarifyWholeDays)).toBeTruthy()
  expect(review.getByText('കോട്ടയം സൈറ്റ്')).toBeTruthy()
  expect(review.getByLabelText<HTMLInputElement>(t.date).value).toBe(yesterday)
  expect(review.queryByRole('button', { name: t.confirm })).toBeNull()
  const dayInput = review.getByRole<HTMLInputElement>('textbox', { name: t.days })
  expect(dayInput.value).toBe('')
  await user.type(dayInput, '2')
  await user.click(review.getByRole('button', { name: t.review }))
  expect(review.getByRole<HTMLInputElement>('textbox', { name: t.days }).value).toBe('2')
  expect(review.getByText(dateLabel(yesterday, 'ml-IN'))).toBeTruthy()
  await user.click(review.getByRole('button', { name: t.cancel }))
  expect(confirm).not.toHaveBeenCalled()
})

it.each([
  ['hi-IN', 'मुझे कल 500 रुपये मिले'],
  ['ml-IN', 'ഇന്നലെ എനിക്ക് 500 രൂപ കിട്ടി'],
] as const)('takes an iPhone-routed %s MP4 through cloud transcription to editable confirmation with metadata-only diagnostics', async (locale, transcript) => {
  window.history.replaceState(null, '', '/?speech-debug=1')
  const upload = fakeCloud('Mozilla/5.0 (iPhone; CPU iPhone OS 26_6 like Mac OS X)', 'audio/mp4;codecs=mp4a.40.2')
  upload.mockResolvedValue(Response.json({ transcript, upstreamStatus: 200 }))
  const { user, t, confirm } = setup(locale)
  await user.click(await screen.findByRole('button', { name: t.tap }))
  await user.click(await screen.findByRole('button', { name: t.stop }))
  const review = within(await screen.findByRole('dialog', { name: t.payment }))
  expect(review.getByRole<HTMLInputElement>('textbox', { name: t.amount }).value).toBe('500')
  expect(review.getByText(transcript)).toBeTruthy()
  expect(review.getByText(dateLabel(yesterday, locale))).toBeTruthy()
  const form = upload.mock.calls[0][1]?.body as FormData
  expect(form.get('audio')).toMatchObject({ name: 'recording.m4a', type: 'audio/mp4' })
  expect(form.get('locale')).toBe(locale)
  const trace = document.querySelector('.speech-diagnostics pre')?.textContent
  expect(trace).toContain('audio/mp4;codecs=mp4a.40.2')
  expect(trace).toContain('6 bytes')
  expect(trace).toContain('upload attempted yes')
  expect(trace).toContain('Sarvam HTTP 200')
  expect(trace).toContain('transcript returned yes')
  expect(trace).not.toContain(transcript)
  await user.click(review.getByRole('button', { name: t.cancel }))
  expect(upload).toHaveBeenCalledOnce()
  expect(confirm).not.toHaveBeenCalled()
})

it('shows an empty cloud result as no speech and allows another recording without creating a draft', async () => {
  const upload = fakeCloud('Mozilla/5.0 (iPhone)', 'audio/mp4')
  upload.mockResolvedValueOnce(Response.json({ error: 'no_transcript', upstreamStatus: 200 }, { status: 422 }))
    .mockResolvedValueOnce(Response.json({ transcript: 'ഇന്ന് ജോലി ചെയ്തു' }))
  const { user, t, confirm } = setup('ml-IN')
  async function record() {
    await user.click(await screen.findByRole('button', { name: t.tap }))
    await user.click(await screen.findByRole('button', { name: t.stop }))
  }
  await record()
  expect(await screen.findByText(t.emptySpeech)).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
  await record()
  expect(await screen.findByRole('dialog', { name: t.work })).toBeTruthy()
  expect(upload).toHaveBeenCalledTimes(2)
  expect(confirm).not.toHaveBeenCalled()
})

it('isolates repeated Malayalam cloud uploads across language changes and cancels without another upload', async () => {
  const emit = fakeRecognition()
  const upload = fakeCloud()
  const finish = Array.from({ length: 2 }, () => {
    let resolve!: (value: Response) => void
    const promise = new Promise<Response>(done => { resolve = done })
    upload.mockImplementationOnce(() => promise)
    return resolve
  })
  const { user, t, confirm } = setup('ml-IN')
  await user.click(await screen.findByRole('button', { name: t.tap }))
  emit.fail('service-not-allowed')
  await user.click(await screen.findByRole('button', { name: t.stop }))
  const first = upload.mock.calls[0][1]?.signal
  await user.click(screen.getByRole('button', { name: /മലയാളം/ }))
  await user.click(screen.getByRole('option', { name: 'हिंदी' }))
  expect(first?.aborted).toBe(true)
  await user.click(screen.getByRole('button', { name: /हिंदी/ }))
  await user.click(screen.getByRole('option', { name: 'മലയാളം' }))
  await user.click(screen.getByRole('button', { name: t.tap }))
  await user.click(await screen.findByRole('button', { name: t.stop }))
  expect(upload).toHaveBeenCalledTimes(2)
  await act(async () => finish[0](Response.json({ transcript: 'എനിക്ക് 500 രൂപ കിട്ടി' })))
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(screen.getByRole('button', { name: t.cancel }))
  expect(upload.mock.calls[1][1]?.signal?.aborted).toBe(true)
  await act(async () => finish[1](Response.json({ transcript: 'എനിക്ക് 600 രൂപ കിട്ടി' })))
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(screen.getByRole('button', { name: t.tap }))
  await screen.findByRole('button', { name: t.stop })
  await user.click(screen.getByRole('button', { name: t.cancel }))
  expect(upload).toHaveBeenCalledTimes(2)
  expect(confirm).not.toHaveBeenCalled()
})

it('asks for a single action when a typed command combines work and payment', async () => {
  const { user, confirm } = setup()
  await typeCommand(user, 'I worked today and received 500.')
  expect(screen.getByText(en.clarifyOneAction)).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(confirm).not.toHaveBeenCalled()
})
