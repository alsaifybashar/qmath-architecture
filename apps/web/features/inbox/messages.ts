import type { Locale } from '../../i18n/config';

export interface InboxMessages {
  heading: string;
  empty: string;
  markAllRead: string;
  markRead: string;
  unread: string;
  open: string;
  more: string;
  loading: string;
  unavailable: string;
  failed: string;
  didRead: string;
  didReadAll: string;
  didLoad: (count: number) => string;
  retry: string;
}

const MESSAGES: Record<Locale, InboxMessages> = {
  en: {
    heading: 'Notifications',
    empty: 'No notifications yet. Reminders and exam results show up here.',
    markAllRead: 'Mark all as read',
    markRead: 'Mark as read',
    unread: 'Unread',
    open: 'Open',
    more: 'Show older',
    loading: 'Loading notifications…',
    unavailable: 'Notifications are not available right now. Everything else works as usual.',
    failed: 'That did not work. Try again.',
    didRead: 'Marked as read.',
    didReadAll: 'All notifications are marked as read.',
    didLoad: (n) => (n === 1 ? '1 older notification loaded.' : `${n} older notifications loaded.`),
    retry: 'Try again',
  },
  sv: {
    heading: 'Notiser',
    empty: 'Inga notiser än. Påminnelser och provresultat visas här.',
    markAllRead: 'Markera alla som lästa',
    markRead: 'Markera som läst',
    unread: 'Oläst',
    open: 'Öppna',
    more: 'Visa äldre',
    loading: 'Laddar notiser…',
    unavailable: 'Notiserna är inte tillgängliga just nu. Allt annat fungerar som vanligt.',
    failed: 'Det gick inte. Försök igen.',
    didRead: 'Markerad som läst.',
    didReadAll: 'Alla notiser är markerade som lästa.',
    didLoad: (n) => (n === 1 ? '1 äldre notis har laddats.' : `${n} äldre notiser har laddats.`),
    retry: 'Försök igen',
  },
};

export function inboxMessages(locale: Locale): InboxMessages {
  return MESSAGES[locale];
}
