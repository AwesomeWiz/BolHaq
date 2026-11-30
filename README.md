# BolHaq

**Your wages. Your language.**

A voice-first wage ledger for migrant construction workers. Record days worked, track payments, and check what is still due in Malayalam, Hindi, or English.

Built for the **Scaler × Wispr Flow Hackathon**.

**[Live demo](https://bolhaq.pages.dev/)** · [GitHub repository](https://github.com/AwesomeWiz/BolHaq) · [Try it with sample data](#try-bolhaq) · [Run locally](#run-locally)

## The problem

When workers move between worksites, attendance may live in a notebook or in memory while wages arrive in partial payments. Matching those payments to the days worked takes effort, particularly when written records use an unfamiliar language. BolHaq gives workers a ledger they can keep themselves and check in a language they understand.

## A wage ledger workers can speak to

**Speak → Review → Confirm → Track**

Tap the microphone and say what happened. BolHaq turns the transcript into an editable proposal for the appropriate worksite. The worker checks the details and explicitly confirms before a workday, payment, or wage change is saved. Conflicting amounts prompt clarification, and a clear statement of non-payment leaves the ledger unchanged. The worker can also type a command or use a form.

## Your language. Your ledger.

The same sample worksite and balance are shown in English, Hindi, and Malayalam. Open an image to see it at full size.

<p align="center">
  <a href="docs/screenshots/bolhaq-english.webp"><img src="docs/screenshots/bolhaq-english.webp" width="31%" alt="English BolHaq home with the English selector, central microphone, and ₹1,500 outstanding at Sample River"></a>
  <a href="docs/screenshots/bolhaq-hindi.webp"><img src="docs/screenshots/bolhaq-hindi.webp" width="31%" alt="Hindi BolHaq home with the Hindi selector, central microphone, and the same ₹1,500 balance"></a>
  <a href="docs/screenshots/bolhaq-malayalam.webp"><img src="docs/screenshots/bolhaq-malayalam.webp" width="31%" alt="Malayalam BolHaq home with the Malayalam selector, central microphone, and the same ₹1,500 balance"></a>
</p>

<p align="center"><strong>English</strong> · <strong>हिंदी</strong> · <strong>മലയാളം</strong></p>

### From a spoken command to a reviewed entry

<p align="center">
  <a href="docs/screenshots/bolhaq-recording.webp"><img src="docs/screenshots/bolhaq-recording.webp" width="31%" alt="The main microphone in its listening state with a recording timer and Cancel button"></a>
  <a href="docs/screenshots/bolhaq-confirmation.webp"><img src="docs/screenshots/bolhaq-confirmation.webp" width="31%" alt="Payment review with the recognized transcript, worksite, date, editable ₹300 amount, and Confirm and save button"></a>
  <a href="docs/screenshots/bolhaq-ledger.webp"><img src="docs/screenshots/bolhaq-ledger.webp" width="31%" alt="Sample River ledger with three days worked, ₹2,100 earned, ₹600 received, and ₹1,500 outstanding"></a>
</p>

<p align="center"><strong>Listening</strong> · <strong>Payment review</strong> · <strong>Worksite ledger</strong></p>

<details>
<summary>Wage statement, payment reminder, and guided tour</summary>

<p align="center">
  <a href="docs/screenshots/bolhaq-statement.webp"><img src="docs/screenshots/bolhaq-statement.webp" width="31%" alt="Wage statement showing the worksite, reporting period, earnings, payments, and balance"></a>
  <a href="docs/screenshots/bolhaq-reminder.webp"><img src="docs/screenshots/bolhaq-reminder.webp" width="31%" alt="Editable Malayalam reminder for Sample River, with a separate language selector for the message"></a>
  <a href="docs/screenshots/bolhaq-onboarding.webp"><img src="docs/screenshots/bolhaq-onboarding.webp" width="31%" alt="Step three of guided onboarding with the microphone highlighted and an example voice command"></a>
</p>

<p align="center"><strong>Statement</strong> · <strong>Reminder</strong> · <strong>Guided tour</strong></p>

</details>

Images show the rendered app in a 390 × 920 mobile browser viewport with fictional records. The listening and payment-review screens use scripted browser speech events.

## Try BolHaq

Open the **[live demo](https://bolhaq.pages.dev/)** in a fresh browser profile and use fictional records.

1. Choose a language. Add a worksite called **Sample River** at ₹700 per day and confirm it.
2. Record one day of work through the microphone, typed command, or form. Check the date and worksite, then confirm.
3. Record a ₹300 payment. Review the amount and confirm. The site balance should show ₹400 outstanding.
4. Open **Wage statement** or **Payment reminder** to preview the worker-entered records or draft a message. Sharing is a separate step.

### Speak naturally

| Language | Example | What opens |
| --- | --- | --- |
| English | “I worked today.” | Workday review |
| Hindi | “मुझे कल 500 रुपये मिले।” | Payment review for ₹500 dated yesterday |
| Malayalam | “ഇന്ന് പണിക്ക് പോയി.” | Workday review |
| Malayalam | “എന്റെ ആകെ ബാക്കി കൂലി എത്ര?” | Outstanding wages across all worksites |

The interpreter supports wage-ledger phrasing and common transcription variants. **What can I say?** shows more examples in the selected language.

## What you can do

| Area | Features |
| --- | --- |
| Work and payments | Create and switch worksites, set daily wages, log workdays, record received payments, and review dates and amounts before saving. |
| Balances and history | See earnings, payments, outstanding wages, and advances for one or all worksites. View dated activity. Historical work retains the wage rate saved with it. |
| Statements and reminders | Filter wage statements by date and print or save them as PDF where supported. Edit a payment reminder in any of the three languages before copying, sharing, or opening WhatsApp. |
| Guided tour and entry options | Follow a five-step interactive tour with narration where available. Use voice, typed commands, or manual forms. |
| Backup and restore | Export the ledger as JSON and preview a backup before confirming replacement. |

## How it works

The central microphone uses browser recognition where supported and can route Hindi or Malayalam to the configured **Sarvam Saaras** cloud path. BolHaq's cloud recorder detects speech and trailing silence when audio analysis is available, and caps clips at eight seconds. First-use consent is required for cloud recording.

The browser keeps the original transcript visible and normalizes a separate copy for the [deterministic interpreter](src/domain/interpretIntent.ts). The interpreter identifies the intent, extracts supported fields, and asks for clarification when needed. A [validated proposal](src/features/proposals.ts) becomes an IndexedDB record only after confirmation. Money is stored as integer paise.

Spoken balance playback is a separate path. It tries browser speech synthesis and can use **Sarvam Bulbul** for Hindi or Malayalam when configured.

| Layer | Implementation |
| --- | --- |
| Interface | React, TypeScript, Vite, Tailwind CSS, Sora, Manrope, and Noto fonts |
| Voice | Web Speech API, MediaRecorder and Web Audio, Sarvam Saaras and Bulbul via Pages Functions |
| Ledger | IndexedDB via `idb`, with domain validation and reporting in TypeScript |
| Delivery | Cloudflare Pages over HTTPS, a static Docker build with Nginx, and GitHub Actions |
| Verification | Vitest and Testing Library, plus Playwright and axe browser checks |

## Privacy and limitations

The ledger stays in the current browser profile. Backups are plain JSON, so keep them private. The transcription endpoint receives a short clip and its language code. For cloud balance playback, the app sends the selected amount, balance type, and locale. API credentials stay server-side. Pages Functions validate inputs, and per-IP rate counters apply when the KV binding is configured. Some browser speech services also process audio remotely. [Deployment and data details](docs/development.md#cloudflare-pages-and-sarvam)

Recognition and narration vary with language, browser, device, connectivity, and background noise. Some iOS language combinations need cloud transcription. Typed and manual entry remain available. The ledger uses whole workdays, and statements reflect worker-entered records. This prototype is ready to try. Field adoption and long-term use still need validation.

## Run locally

Use Node.js 24 LTS to match CI. The package requires Node.js 22.12 or later.

```bash
git clone https://github.com/AwesomeWiz/BolHaq.git
cd BolHaq
npm ci
npm run dev
```

Open [the local Vite app](http://localhost:5173/). On Windows, use `npm.cmd` in PowerShell if `npm.ps1` is blocked. The frontend and Docker build start without API keys. Browser speech depends on device support. For cloud configuration, Docker, CI, mobile testing, and screenshot capture, see the [development guide](docs/development.md).

## What’s next

Test the workflow with migrant construction workers on low-cost phones, in their preferred languages and under typical background noise. Observe whether workers understand the review screen, can recover from recognition errors, and return to check their balances. Use those findings to guide accessibility and dialect coverage.
