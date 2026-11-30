/* global document, Image, localStorage, window */
import { Buffer } from 'node:buffer'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import process from 'node:process'
import { URL } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const origin = new URL(process.env.BOLHAQ_QA_URL ?? 'http://127.0.0.1:4174/')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Use a local preview for demo data')
const output = new URL('../docs/screenshots/', import.meta.url)
const browser = await chromium.launch({ executablePath: process.env.BOLHAQ_QA_CHROME })
const sampleSite = 'Sample River'

async function session(locale, storageState) {
  const context = await browser.newContext({
    storageState, viewport: { width: 390, height: 920 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, reducedMotion: 'reduce', timezoneId: 'Asia/Kolkata',
  })
  await context.route('**/*', route => {
    return new URL(route.request().url()).origin === origin.origin && !new URL(route.request().url()).pathname.startsWith('/api/')
      ? route.continue() : route.abort()
  })
  await context.addInitScript(locale => {
    localStorage.setItem('bolhaq-language', locale)
    if (window.speechSynthesis) {
      // Settle the narration state without playing audio on a headless capture host.
      window.speechSynthesis.speak = utterance => utterance.onend?.()
    }
    // Drive the real UI with the same shape as browser speech events.
    window.SpeechRecognition = class {
      start() {
        window.demoRecognition = this
        this.onstart?.()
        this.onaudiostart?.()
      }
      stop() { this.onend?.() }
      abort() {}
    }
  }, locale)

  const page = await context.newPage()
  await page.clock.setFixedTime(new Date('2026-11-27T06:30:00Z'))
  await page.goto(origin.href)
  await page.locator('.add-worksite').waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.locator('html').getAttribute('lang'), locale)
  return { context, page }
}

async function command(page, text) {
  const toggle = page.locator('[aria-controls="typed-command"]')
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
  await page.locator('#typed-command input').fill(text)
  await page.locator('#typed-command button[type="submit"]').click()
}

async function capture(page, filename) {
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), filename)
  assert.equal(await page.locator('.language-trigger[aria-expanded="true"], .speech-diagnostics').count(), 0)
  const png = await page.screenshot({ animations: 'disabled' })
  const encoder = await browser.newPage()
  try {
    const webp = await encoder.evaluate(async source => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + source
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      canvas.getContext('2d').drawImage(image, 0, 0)
      return canvas.toDataURL('image/webp', 0.97)
    }, png.toString('base64'))
    assert.ok(webp.startsWith('data:image/webp;base64,'))
    await writeFile(new URL(filename + '.webp', output), Buffer.from(webp.split(',')[1], 'base64'))
  } finally {
    await encoder.close()
  }
}

try {
  await mkdir(output, { recursive: true })
  const seed = await session('en-IN')
  for (const text of [
    `Add worksite ${sampleSite} at 700 rupees per day.`,
    'I worked 3 days yesterday.',
    'I received 600 rupees yesterday.',
  ]) {
    await command(seed.page, text)
    await seed.page.getByRole('button', { name: 'Confirm and save' }).click()
    await seed.page.locator('dialog[open]').waitFor({ state: 'hidden' })
  }
  assert.equal(await seed.page.locator('.employer-select option:checked').textContent(), sampleSite)
  assert.match(await seed.page.locator('.balance-value').textContent(), /1,500/)
  const state = await seed.context.storageState({ indexedDB: true })
  await seed.context.close()

  for (const [locale, name] of [['en-IN', 'english'], ['hi-IN', 'hindi'], ['ml-IN', 'malayalam']]) {
    const { context, page } = await session(locale, state)
    assert.match(await page.locator('.balance-value').textContent(), /1,500/)
    await capture(page, 'bolhaq-' + name)
    if (locale === 'en-IN') {
      await page.locator('.mic-button').click()
      await page.evaluate(() => window.demoRecognition.onsoundstart?.())
      await page.locator('.voice-panel[data-state="listening"]').waitFor()
      await page.clock.setFixedTime(new Date('2026-11-27T06:30:03Z'))
      await page.getByText('00:03', { exact: true }).waitFor()
      await capture(page, 'bolhaq-recording')
      await page.evaluate(() => {
        const recognition = window.demoRecognition
        recognition.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'I received Rs 300 today.' }], { isFinal: true })] })
        recognition.onend?.()
      })
      const sheet = page.locator('dialog[open]')
      assert.equal(await sheet.locator('input[name="amount"]').inputValue(), '300')
      await capture(page, 'bolhaq-confirmation')
      await page.keyboard.press('Escape')
      await sheet.waitFor({ state: 'hidden' })
      assert.match(await page.locator('.balance-value').textContent(), /1,500/)
      await page.locator('.wage-summary').evaluate(element => element.scrollIntoView({ block: 'start' }))
      await capture(page, 'bolhaq-ledger')

      await page.getByRole('button', { name: 'Wage statement', exact: true }).click()
      await sheet.getByText(sampleSite, { exact: true }).last().waitFor()
      await capture(page, 'bolhaq-statement')
    }
    if (locale === 'ml-IN') {
      await page.getByRole('button', { name: 'കൂലി ഓർമ്മപ്പെടുത്തൽ', exact: true }).click()
      const draft = page.locator('dialog[open] textarea')
      assert.match(await draft.inputValue(), new RegExp(sampleSite))
      await capture(page, 'bolhaq-reminder')
    }
    await context.close()
  }

  const tour = await session('en-IN')
  await tour.page.getByRole('button', { name: 'Start guided tour' }).click()
  await tour.page.getByRole('button', { name: 'Next', exact: true }).click()
  await tour.page.getByRole('button', { name: 'Next', exact: true }).click()
  await tour.page.locator('.tour-spotlight[data-target="mic"]').waitFor()
  await capture(tour.page, 'bolhaq-onboarding')
  await tour.context.close()
} finally {
  await browser.close()
}
