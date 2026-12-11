import en from './messages/en.json';
import sv from './messages/sv.json';
import type { Locale } from './config';

export type Messages = typeof en;

const BUNDLES: Record<Locale, Messages> = { en, sv };

export function getMessages(locale: Locale): Messages {
  return BUNDLES[locale];
}
