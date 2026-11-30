# BolHaq development guide

[Project overview](../README.md) · [Live prototype](https://bolhaq.pages.dev/)

## Local development and checks

Use Node.js 24 LTS and npm. From the repository root, run `npm ci` and `npm run dev`, then open http://localhost:5173/. On Windows PowerShell, use `npm.cmd` if the script execution policy blocks `npm.ps1`.

```bash
npm test
npm run typecheck
npm run lint
npm run build
npm run preview
```

The frontend builds without credentials. Typed commands and forms work on a local build. Browser speech depends on the local browser, language services, and microphone permission. Vite serves the frontend, so testing the cloud endpoints locally requires a Pages Functions environment.

## Cloudflare Pages and Sarvam

Create a Pages project from this repository with the root directory set to the repository root, production branch `main`, build command `npm run build`, output directory `dist`, and Node.js 24. Pages picks up [the Functions directory](../functions) from the repository. Use the assigned HTTPS domain or an HTTPS custom domain for microphone, clipboard, and native sharing support. [Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)

Cloud speech is optional. Configure the bindings in each Pages environment you intend to test. Production and preview settings are separate.

| Binding | Purpose |
| --- | --- |
| `CLOUD_SPEECH_ENABLED` | Set to `true` to enable the speech endpoints. The handlers return an unavailable response when disabled. |
| `SARVAM_API_KEY` | Encrypted server-side secret required when enabling cloud speech. Set it in Pages settings and keep it out of client environment variables, Git, and screenshots. |
| `SPEECH_KV` | Optional Cloudflare KV namespace used for per-IP rate counters and caching fixed tour audio. Configure it for a hosted cloud demo. The endpoint-level counters apply only with this binding. |

Use Wrangler Pages development mode when testing Functions locally. Keep local secrets out of version control and use separate test settings if enabling the provider. [Pages Functions local development](https://developers.cloudflare.com/pages/functions/local-development/) · [Pages bindings and secrets](https://developers.cloudflare.com/pages/functions/bindings/)

- `POST /api/speech/transcribe` accepts a short recording and `hi-IN` or `ml-IN`. The app caps capture at eight seconds. The proxy checks locale, the base audio MIME type, and file size up to 256,000 bytes. It sends a matching filename such as `recording.m4a` for MP4 or `recording.aac` for raw AAC, sets an upstream deadline, and returns the transcript to the browser. With KV configured, the endpoint checks three requests per minute and 30 per day per IP.
- `POST /api/speech/balance` accepts the balance amount in paise, balance type, and locale for the Bulbul fallback. The endpoint validates the fields before generating speech. The browser uses its own synthesis when a compatible voice responds successfully.
- `POST /api/speech/narration` accepts a supported locale and tour step. It maps them to fixed copy on the server and can cache the generated audio in KV. The tour also supports compatible browser voices and registered local assets. Written steps stay available when audio is unavailable.

The application stores the ledger in browser IndexedDB. The transcription request contains the clip and locale, and cloud balance narration sends the fields needed to speak that balance. Browser speech can also use a vendor service. The app does not persist microphone recordings or transcripts in the ledger. Provider processing and retention depend on the configured service.

## Docker and continuous integration

```bash
docker compose up --build
# Visit http://localhost:8080/
docker compose down
```

Docker builds the static frontend with Node and serves `dist` through Nginx. Its startup needs no secrets, and the image does not execute Pages Functions. The [verification workflow](../.github/workflows/verify.yml) installs the locked dependencies, checks tests, types, lint and the production build, then starts Docker Compose and checks both the HTML and bundled JavaScript over HTTP.

## Interpreter and ledger behavior

Typed commands and speech transcripts reach the [same interpreter](../src/domain/interpretIntent.ts). It keeps original speech text for review, normalizes digits and whitespace, resolves dates, and extracts supported slots. Consult the [normalization and dates](../src/domain/transcript.ts), [amount rules](../src/domain/intentNumbers.ts), [read cues](../src/domain/intentReads.ts), [write-slot rules](../src/domain/intentWrites.ts), and [report aliases](../src/domain/reportCommands.ts) before extending an intent. Add a representative utterance plus a nearby ambiguous or unsafe case.

Dates left implicit use today in review. Explicit conflicting dates require clarification. A completed Hindi statement with **कल** means yesterday. A clear statement of non-payment leaves the ledger unchanged. Ambiguous worksite names prompt a selection and conflicting amounts prompt correction. Backdated work uses the agreement shown at review. Corrections retain the original saved rate, and multi-day work quantities are stored under one reporting date.

Run the intent benchmark on the [frozen authored corpus](../src/tests/fixtures/intentEvaluation.ts).

```bash
npm test -- src/tests/intentBenchmark.test.ts --disableConsoleIntercept
```

Set `BOLHAQ_BENCHMARK_BASELINE=1` to compare the earlier compatibility rules and `BOLHAQ_BENCHMARK_DEBUG=1` to list misses. The corpus measures interpretation of written transcripts, separate from device speech accuracy and field adoption.

### Reports and backups

- Wage statements use a worksite and period. The ending balance incorporates records through that period's end. Statements carry a worker-entered data disclaimer and can be shared as text or printed to PDF where supported.
- Reminders use the selected worksite's current outstanding balance. The worker can edit the text and pick the message language independently of the interface. Copy, native share, and WhatsApp require explicit interaction. WhatsApp opens a draft for the worker to send.
- The all-worksites view shows outstanding amounts and advances separately. Advances at one site do not offset another site's outstanding wages.
- A local `BolHaq-Backup-YYYY-MM-DD.json` export contains the worksites, agreements and historical rates, work entries, payments, and selected worksite. Restore accepts a version 1 file up to 10 MB and shows counts before confirming replacement. Export the existing ledger before a restore if you want to keep it.
- Storage is scoped to the browser profile, device, and origin. Local Vite, Docker, and each Pages hostname have separate ledgers. Use backup and restore to copy records between them.

## Browser and device checks

`scripts/check-mobile.mjs` uses Playwright Chromium and WebKit with axe. It checks seven viewport widths from 320 to 1440 CSS pixels in all three languages and repeats layout checks with doubled root text size. Scripted recognition events exercise prefill and cancellation in the real UI.

On physical devices, use test data over HTTPS. In Android Chrome, repeat recordings in Malayalam, Hindi, and English. Switch languages during a run, try short speech, pauses, background noise, and the eight-second cloud limit. Retry after silence or cancellation. Check the provider label, recognized text, editable confirmation, and saved records. Verify read-aloud, print/share, and backup separately when testing a release.

In Safari and Chrome on iPhone, try each language, refresh, and repeat after a tour narration. Record the iOS and browser versions and whether microphone permissions are enabled. Earlier Safari 26.6 traces showed a result in English, a capture that ended with no result or error in Hindi, and `service-not-allowed` before capture in Malayalam.

### iPhone cloud transcription checklist

Use an HTTPS Pages build that contains this change and has cloud speech enabled in that environment. Open its URL with `?speech-debug=1` in iPhone Safari, then repeat in iPhone Chrome. The panel is opt-in and holds metadata in memory. Use an isolated test profile or a sample worksite.

1. Choose Malayalam, start from the central microphone, and accept the first-use cloud consent if prompted. Confirm the provider reads **Sarvam Cloud AI**. Speak `ഇന്നലെ എനിക്ക് 500 രൂപ കിട്ടി.` and let trailing silence stop capture. Repeat with manual stop and a second recording.
2. Expect editable ₹500 and yesterday's date. Cancel the review and verify the test ledger has no new payment. Repeat in Hindi with `मुझे कल 500 रुपये मिले।`, then switch to English and verify the browser recognition path. Repeat after refresh to check the saved consent.
3. For any failure, copy the event rows for that session, including the actual recorder and final Blob MIME, captured time, bytes, stop reason, upload attempted, Pages HTTP status, Sarvam HTTP status when available, and whether a nonempty transcript returned. Captured time measures the recording session, and may differ from the duration the provider decodes. Share metadata from test phrases only.
4. Use the last stage to narrow the cause. An empty finalized Blob is local and produces no upload. `disabled` or `missing_config` points to Pages settings for the tested environment. `quota` identifies rate limiting. `unsupported_format` is a Pages validation failure. `upstream_rejected` indicates Sarvam declined the submitted request, and `no_transcript` indicates that Sarvam responded without usable text.

Vite can show browser and recording diagnostics but does not run Pages Functions. To use Vite on a phone, configure trusted local HTTPS with `BOLHAQ_DEV_TLS_CERT` and `BOLHAQ_DEV_TLS_KEY`, or use a temporary tunnel to the local development port. [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) · [Saaras REST audio formats](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe)

### Automatic balance answers on Safari and Chrome

On an HTTPS build, use sample sites with a pending amount, a settled balance, and an advance.

1. In iPhone Safari, select Malayalam, Hindi, and English in turn. Ask a pending-wage question from the microphone. Check that the written balance appears and playback starts after recording stops. For a named worksite, verify that the existing selection stays unchanged. Ask for the total and verify that advances do not offset other sites' pending wages.
2. If autoplay is blocked, tap **Hear balance** once. For a cached Bulbul clip, the tap starts playback of that clip directly. The microphone tap warms the browser voice list, and Safari can still apply its autoplay policy to the later response. Worksite names are spoken locally when a compatible browser voice plays the answer. The existing Bulbul request contains only the locale, balance type, and amount, so the name remains on screen during cloud playback.
3. In Android Chrome, repeat the same query twice. Check that each result speaks once. Start another recording, change language during playback, start the guided tour, close the overview, and switch tabs to verify interruption. A typed query and a manually opened overview should stay quiet. Tap the balance card speaker to confirm manual playback still works.

## Reproduce the README screenshots

The [capture script](../scripts/capture-readme.mjs) uses a local production preview, disposable Playwright contexts, and an isolated demo ledger. It captures a 390 × 920 CSS-pixel viewport at 2× scale and encodes each screenshot to WebP. The listening and review states use scripted browser speech events. The capture settles browser narration without playing audio. The script accepts loopback origins and blocks the speech API calls.

Install the browser tooling outside the repository. Start the preview in a separate terminal.

```bash
npm ci
npm run build
npm run preview -- --port 4174 --strictPort
```

On macOS or Linux, with a shell that supports environment assignments:

```bash
npm install --prefix /tmp/bolhaq-qa playwright-core axe-core
node /tmp/bolhaq-qa/node_modules/playwright-core/cli.js install chromium webkit
NODE_PATH=/tmp/bolhaq-qa/node_modules node scripts/capture-readme.mjs
```

On Windows PowerShell:

```powershell
$qa = Join-Path $env:TEMP 'bolhaq-qa'
npm.cmd install --prefix $qa playwright-core axe-core
node (Join-Path $qa 'node_modules/playwright-core/cli.js') install chromium webkit
$env:NODE_PATH = Join-Path $qa 'node_modules'
node scripts/capture-readme.mjs
```

Use `BOLHAQ_QA_CHROME` for an installed Chrome executable or `BOLHAQ_QA_URL` for a different loopback preview URL. Run `node scripts/check-mobile.mjs` with the same QA setup to verify responsive behavior. Compare screenshots at full size before committing.

### Visual system

Cobalt `#355AE8` marks main actions, Deep Midnight `#111722` anchors the voice surface, and Soft Canvas `#F6F7FA` frames the ledger. Coral `#F16A5B` indicates recording, and Receipt Green `#16855D` marks received payments. Sora and Manrope support English typography, with Noto Sans Malayalam and Devanagari for the regional scripts. [KhataJi design notes](../references/KhataJi-DESIGN.md) · [Wispr Flow design notes](../references/wisprflow.ai-DESIGN.md)
