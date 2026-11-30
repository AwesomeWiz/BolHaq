import { expect, it } from 'vitest'
import { interpretIntent } from '../domain/interpretIntent'

const context = {
  today: '2026-11-27',
  worksites: [{ id: 'active', name: 'ABC Construction' }, { id: 'kottayam', name: 'കോട്ടയം സൈറ്റ്' }],
  activeWorksiteId: 'active',
}

it.each([
  'ബാക്കി കൂലി ചോദിക്കാൻ ഒരു മെസ്സേജ് തയ്യാറാക്കു.',
  'ബാക്കി കൂലി ചോദിക്കാൻ ഒരു മെസേജ് തയ്യാറാക്കൂ',
  'ബാക്കി കൂലി ചോദിക്കാൻ ഒരു സന്ദേശം തയ്യാറാക്കൂ',
  'ബാക്കി കൂലി ചോദിക്കാൻ മെസ്സേജ് തയ്യാറാക്കണം',
  'എനിക്ക് കിട്ടാനുള്ള കൂലി ചോദിക്കാൻ മെസ്സേജ് തയ്യാറാക്കൂ',
  'കുടിശ്ശിക കൂലി ചോദിക്കാൻ ഒരു മെസ്സേജ് തയ്യാറാക്കൂ',
  'ബാക്കി പൈസ ചോദിക്കാൻ ഒരു മെസ്സേജ് തയ്യാറാക്കൂ',
  'ബാക്കി കൂലിക്ക് ഒരു റിമൈൻഡർ തയ്യാറാക്കൂ',
  'ബാക്കി കൂലി ചോദിക്കാൻ MESSAGE തയ്യാറാക്കു',
])('prepares a read-only Malayalam reminder for %s', original => {
  expect(interpretIntent(original, context)).toMatchObject({
    intent: 'PREPARE_PAYMENT_REMINDER', original, worksiteId: 'active', status: 'understood', requiresConfirmation: false,
  })
})

it.each(['worksite', 'work site', 'work-site'])('matches the command noun %s while preserving the worksite name', noun => {
  const original = `add ${noun} ABC construction at 200 rupees per day`
  expect(interpretIntent(original, context)).toMatchObject({
    intent: 'CREATE_WORKSITE', original, parameters: { name: 'ABC construction', rate: 20_000 }, status: 'understood', requiresConfirmation: true,
  })
  expect(interpretIntent(`add ${noun} ABC Work Site at ₹200 per day`, context)).toMatchObject({
    parameters: { name: 'ABC Work Site', rate: 20_000 },
  })
})

it.each(['worksites', 'work sites', 'work-sites'])('recognizes an aggregate query about all %s', noun => {
  expect(interpretIntent(`How much am I owed across all ${noun}?`, context).intent).toBe('QUERY_TOTAL_BALANCE')
})

it.each(['200 rupees', '200 rs', '200 rs.', 'Rs 200', 'Rs. 200', '₹200', '200 INR', '200 rupay', '200 rupee', 'two hundred rupees'])(
  'parses one exact wage amount from %s', amount => {
    const original = `add worksite   ABC construction at ${amount} per day`
    expect(interpretIntent(original, context)).toMatchObject({ intent: 'CREATE_WORKSITE', original, parameters: { rate: 20_000 } })
  },
)

it.each(['200 रुपये', '200 रुपए', '200 रुपया', 'दो सौ रुपये', '200 rs', '₹200'])('prefills a dated Hindi payment from %s', amount => {
  expect(interpretIntent(`मुझे कल ${amount} मिले`, context)).toMatchObject({
    intent: 'RECORD_PAYMENT', parameters: { amount: 20_000, date: '2026-11-26' }, worksiteId: 'active',
  })
})

it.each(['200 രൂപ', 'ഇരുനൂറ് രൂപ', '200 രുപ', '200 രൂപയാണ്', '200 rs', '₹200'])('normalizes Malayalam daily-rate amount %s', amount => {
  expect(interpretIntent(`എന്റെ ദിവസക്കൂലി ${amount}`, context)).toMatchObject({
    intent: 'SET_DAILY_WAGE', parameters: { rate: 20_000 },
  })
})

it.each([
  ['I received 500 rs yesterday', 50_000],
  ['मुझे कल 500 रुपये मिले', 50_000],
  ['I received 2000 rs yesterday', 200_000],
])('preserves the full amount in %s', (original, amount) => {
  expect(interpretIntent(original, context)).toMatchObject({
    intent: 'RECORD_PAYMENT', original, parameters: { amount, date: '2026-11-26' }, requiresConfirmation: true,
  })
})

it.each([
  ['ഇന്ന് ജോലി ചെയ്തു', '2026-11-27', 'active', 1],
  ['ഇന്നലെ ഒരു ദിവസം ജോലി ചെയ്തു', '2026-11-26', 'active', 1],
  ['ഇന്നലെ കോട്ടയം സൈറ്റിൽ ജോലി ചെയ്തു', '2026-11-26', 'kottayam', 1],
  ['ഇന്നലെ കോട്ടയം സൈറ്റിൽ രണ്ട് ദിവസം ജോലി ചെയ്തു', '2026-11-26', 'kottayam', 2],
  ['ഇന്നലെ രണ്ട് ദിവസം കോട്ടയം സൈറ്റിൽ ജോലി ചെയ്തു', '2026-11-26', 'kottayam', 2],
])('extracts whole workdays from %s', (original, date, worksiteId, days) => {
  expect(interpretIntent(original, context)).toMatchObject({ intent: 'RECORD_WORK', parameters: { days, date }, worksiteId, status: 'understood' })
})

it.each(['ഇന്നലെ അര ദിവസം ജോലി ചെയ്തു', 'ഇന്നലെ കോട്ടയം സൈറ്റിൽ അര ദിവസം ജോലി ചെയ്തു.'])('asks for a whole-day clarification for %s', original => {
  expect(interpretIntent(original, context)).toMatchObject({
    intent: 'RECORD_WORK', original, parameters: { days: null, date: '2026-11-26' }, issue: 'wholeDays', missing: ['days'],
  })
})

it('requires a worksite choice when two exact variants match and never substitutes the active worksite for an unknown name', () => {
  const duplicate = { ...context, worksites: [...context.worksites, { name: 'കോട്ടയം', id: 'short' }] }
  const original = 'ഇന്നലെ രണ്ട് ദിവസം കോട്ടയം സൈറ്റിൽ ജോലി ചെയ്തു'
  expect(interpretIntent(original, duplicate)).toMatchObject({ missing: ['worksite'], issue: 'worksiteAmbiguous', status: 'ambiguous' })
  expect(interpretIntent(original.replace('കോട്ടയം', 'കൊച്ചി'), context)).toMatchObject({ missing: ['worksite'], issue: 'worksite' })
})

it.each([
  ['I have not received 500 rupees', 'PAYMENT_NOT_RECEIVED'],
  ['I will receive 500 rupees tomorrow', 'UNKNOWN'],
  ['I paid 500 rupees yesterday', 'UNKNOWN'],
  ['എനിക്ക് എത്ര രൂപ കിട്ടാനുണ്ട്?', 'QUERY_WORKSITE_BALANCE'],
  ['The weather is sunny', 'UNKNOWN'],
])('keeps %s out of the write workflow', (original, intent) => {
  expect(interpretIntent(original, context)).toMatchObject({ intent, requiresConfirmation: false })
})

it('requires clarification when one payment phrase has two conflicting amounts', () => {
  expect(interpretIntent('I received Rs. 200 or 2000 rupees yesterday', context)).toMatchObject({
    intent: 'RECORD_PAYMENT', status: 'ambiguous', parameters: { amount: null }, missing: ['amount'],
  })
})
