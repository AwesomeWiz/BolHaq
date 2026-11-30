import type { Locale } from '../locales'
import type { Messages } from '../locales/en'
import { spokenMoney } from '../services/readAloud'
import type { BalancePlayRequest } from '../services/readAloud'

export type BalanceAnswer = BalancePlayRequest & { locale: Locale; text: string; scope: 'site' | 'total' }

function spokenAmount(paise: bigint, locale: Locale) {
  if (locale === 'ml-IN') return spokenMoney(paise, locale)
  const rupees = paise / 100n
  const cents = paise % 100n
  const format = new Intl.NumberFormat(locale, { useGrouping: false })
  const whole = format.format(rupees)
  const fraction = format.format(cents)
  if (locale === 'hi-IN') return cents ? `${whole} रुपये और ${fraction} पैसे` : `${whole} रुपये`
  const amount = `${whole} ${rupees === 1n ? 'rupee' : 'rupees'}`
  return cents ? `${amount} and ${fraction} paise` : amount
}

export function balanceAnswer(balance: bigint, locale: Locale, t: Messages, site?: string): BalanceAnswer {
  const paise = balance < 0n ? -balance : balance
  const balanceType = balance === 0n ? 'settled' : balance < 0n ? 'advance' : 'outstanding'
  const template = site === undefined
    ? (balanceType === 'settled' ? t.spokenSettledTotal : t.spokenPendingTotal)
    : (balanceType === 'settled' ? t.spokenSettledAtSite : balanceType === 'advance' ? t.spokenAdvanceAtSite : t.spokenPendingAtSite)
  const text = template.replace(/\{(?:amount|site)\}/g, field => field === '{site}' ? (site ?? '') : spokenAmount(paise, locale))
  return { paise, balanceType, locale, text, scope: site === undefined ? 'total' : 'site' }
}
