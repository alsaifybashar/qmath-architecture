import type { Locale } from '../../i18n/config';

export interface InboxMessages {
  heading: string;
  empty: string;
  toCourses: string;
  markAllRead: string;
  markRead: string;
  unread: string;
  open: string;
  more: string;
  loading: string;
  unavailable: string;
  failed: string;
  retry: string;
}

const MESSAGES: Record<Locale, InboxMessages> = {
  en: {
    heading: 'Notifications',
    empty: 'No notifications yet. Reminders and exam results show up here.',
    toCourses: 'Go to your courses',
    markAllRead: 'Mark all as read',
    markRead: 'Mark as read',
    unread: 'Unread',
    open: 'Open',
    more: 'Show older',
    loading: 'Loading notifications…',
    unavailable: 'Notifications are not available right now. Everything else works as usual.',
    failed: 'That did not work. Try again.',
    retry: 'Try again',
  },
  sv: {
    heading: 'Notiser',
    empty: 'Inga notiser än. Påminnelser och provresultat visas här.',
    toCourses: 'Till kurserna',
    markAllRead: 'Markera alla som lästa',
    markRead: 'Markera som läst',
    unread: 'Oläst',
    open: 'Öppna',
    more: 'Visa äldre',
    loading: 'Laddar notiser…',
    unavailable: 'Notiserna är inte tillgängliga just nu. Allt annat fungerar som vanligt.',
    failed: 'Det gick inte. Försök igen.',
    retry: 'Försök igen',
  },
};

export function inboxMessages(locale: Locale): InboxMessages {
  return MESSAGES[locale];
}
