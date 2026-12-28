import type { Locale } from '../../i18n/config';

export interface ConsentMessages {
  heading: string;
  body: string;
  essentialNote: string;
  analytics: string;
  analyticsHint: string;
  deviceSignals: string;
  deviceSignalsHint: string;
  recordings: string;
  recordingsHint: string;
  marketingEmail: string;
  acceptAll: string;
  essentialOnly: string;
  choose: string;
  save: string;
  settings: string;
}

const MESSAGES: Record<Locale, ConsentMessages> = {
  en: {
    heading: 'Your privacy',
    body: 'Formla only collects what it needs to run. With your permission we also measure how the app is used and which devices it runs on, under a pseudonym, to improve it. You can change your choice at any time under Privacy settings.',
    essentialNote: 'Essential data (sign-in, security, your learning progress) is always processed.',
    analytics: 'Usage analytics',
    analyticsHint: 'Which pages and features are used, under a pseudonym.',
    deviceSignals: 'Device information',
    deviceSignalsHint: 'Screen size and pixel density, orientation, theme, time zone, network type and speed, the number of audio outputs, and battery level and charging where the browser offers them.',
    recordings: 'Recordings of your use',
    recordingsHint: 'A recording of what you do on a page, to find what is hard to use. Off unless you choose it. Text you type is always hidden, and sign-in, account, notes and exams are never recorded.',
    marketingEmail: 'News and offers by email',
    acceptAll: 'Accept all',
    essentialOnly: 'Essential only',
    choose: 'Choose',
    save: 'Save my choice',
    settings: 'Privacy settings',
  },
  sv: {
    heading: 'Din integritet',
    body: 'Formla samlar bara in det som behövs för att tjänsten ska fungera. Med ditt samtycke mäter vi också hur appen används och vilka enheter den körs på, under pseudonym, för att förbättra den. Du kan ändra ditt val när som helst under Integritetsinställningar.',
    essentialNote: 'Nödvändiga uppgifter (inloggning, säkerhet, dina studieframsteg) behandlas alltid.',
    analytics: 'Användningsstatistik',
    analyticsHint: 'Vilka sidor och funktioner som används, under pseudonym.',
    deviceSignals: 'Enhetsinformation',
    deviceSignalsHint: 'Skärmstorlek och pixeltäthet, orientering, tema, tidszon, nätverkstyp och hastighet, antal ljudutgångar samt batterinivå och laddning där webbläsaren erbjuder det.',
    recordings: 'Inspelningar av din användning',
    recordingsHint: 'En inspelning av vad du gör på en sida, för att hitta det som är svårt att använda. Av om du inte väljer det. Text du skriver döljs alltid, och inloggning, konto, anteckningar och prov spelas aldrig in.',
    marketingEmail: 'Nyheter och erbjudanden via e-post',
    acceptAll: 'Godkänn alla',
    essentialOnly: 'Endast nödvändiga',
    choose: 'Välj själv',
    save: 'Spara mitt val',
    settings: 'Integritetsinställningar',
  },
};

export function consentMessages(locale: Locale): ConsentMessages {
  return MESSAGES[locale];
}
