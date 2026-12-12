import type { Locale } from '../../i18n/config';

export type ResultKey =
  | 'signInFailed'
  | 'signUpSent'
  | 'resetSent'
  | 'passwordTooShort'
  | 'passwordChanged'
  | 'codeRejected'
  | 'totpRemoved'
  | 'saved'
  | 'deletionScheduled'
  | 'confirmMismatch'
  | 'unavailable'
  | 'failed';

export type Provider = 'google' | 'azure' | 'apple';

export interface AccountMessages {
  languageName: string;
  signInHeading: string;
  reauthLead: string;
  email: string;
  password: string;
  passwordHint: string;
  signIn: string;
  noAccount: string;
  signUpHeading: string;
  signUp: string;
  haveAccount: string;
  orContinueWith: string;
  providers: Record<Provider, string>;
  forgotHeading: string;
  sendReset: string;
  mfaHeading: string;
  mfaLead: string;
  code: string;
  verify: string;
  accountHeading: string;
  profileHeading: string;
  displayName: string;
  language: string;
  timezone: string;
  theme: string;
  themes: Record<'system' | 'light' | 'dark', string>;
  save: string;
  passwordHeading: string;
  newPassword: string;
  changePassword: string;
  totpHeading: string;
  totpOn: string;
  totpOff: string;
  totpStart: string;
  totpQrAlt: string;
  totpSecret: string;
  totpRemove: string;
  signOut: string;
  deleteHeading: string;
  deleteLead: string;
  deleteConfirm: string;
  deleteButton: string;
  results: Record<ResultKey, string>;
}

const MESSAGES: Record<Locale, AccountMessages> = {
  en: {
    languageName: 'English',
    signInHeading: 'Sign in',
    reauthLead: 'For your safety, sign in again to continue.',
    email: 'Email',
    password: 'Password',
    passwordHint: 'At least 12 characters.',
    signIn: 'Sign in',
    noAccount: 'No account yet? Create one',
    signUpHeading: 'Create an account',
    signUp: 'Create account',
    haveAccount: 'Already have an account? Sign in',
    orContinueWith: 'Or continue with',
    providers: { google: 'Continue with Google', azure: 'Continue with Microsoft', apple: 'Continue with Apple' },
    forgotHeading: 'Forgot your password?',
    sendReset: 'Send reset link',
    mfaHeading: 'Two-step verification',
    mfaLead: 'Enter the 6-digit code from your authenticator app.',
    code: 'Code',
    verify: 'Verify',
    accountHeading: 'Account',
    profileHeading: 'Profile',
    displayName: 'Display name',
    language: 'Language',
    timezone: 'Time zone',
    theme: 'Theme',
    themes: { system: 'Follow the device', light: 'Light', dark: 'Dark' },
    save: 'Save',
    passwordHeading: 'Password',
    newPassword: 'New password',
    changePassword: 'Change password',
    totpHeading: 'Two-step verification',
    totpOn: 'Two-step verification is on.',
    totpOff: 'Add a code from an authenticator app to every sign-in.',
    totpStart: 'Set up two-step verification',
    totpQrAlt: 'QR code to scan with your authenticator app',
    totpSecret: 'Or enter this key',
    totpRemove: 'Turn off two-step verification',
    signOut: 'Sign out',
    deleteHeading: 'Delete account',
    deleteLead: 'Your account is deleted after 7 days. You are signed out now, and you can contact support to cancel within those 7 days.',
    deleteConfirm: 'Type DELETE to confirm',
    deleteButton: 'Delete my account',
    results: {
      signInFailed: 'Sign-in failed. Check your email and password, and that your email address is confirmed.',
      signUpSent: 'Check your inbox: we sent a link to confirm your email address.',
      resetSent: 'If an account uses that address, we sent it a link to set a new password.',
      passwordTooShort: 'Use at least 12 characters.',
      passwordChanged: 'Your password was changed.',
      codeRejected: 'That code did not work. Try the current code.',
      totpRemoved: 'Two-step verification is off.',
      saved: 'Saved.',
      deletionScheduled: 'Your account will be deleted on {detail}. You have been signed out.',
      confirmMismatch: 'Type DELETE in capital letters.',
      unavailable: 'This is temporarily unavailable. Try again in a few minutes.',
      failed: 'Something went wrong. Try again.',
    },
  },
  sv: {
    languageName: 'Svenska',
    signInHeading: 'Logga in',
    reauthLead: 'Logga in igen för att fortsätta. Det skyddar ditt konto.',
    email: 'E-post',
    password: 'Lösenord',
    passwordHint: 'Minst 12 tecken.',
    signIn: 'Logga in',
    noAccount: 'Inget konto än? Skapa ett',
    signUpHeading: 'Skapa konto',
    signUp: 'Skapa konto',
    haveAccount: 'Har du redan ett konto? Logga in',
    orContinueWith: 'Eller fortsätt med',
    providers: { google: 'Fortsätt med Google', azure: 'Fortsätt med Microsoft', apple: 'Fortsätt med Apple' },
    forgotHeading: 'Glömt lösenordet?',
    sendReset: 'Skicka återställningslänk',
    mfaHeading: 'Tvåstegsverifiering',
    mfaLead: 'Ange den sexsiffriga koden från din autentiseringsapp.',
    code: 'Kod',
    verify: 'Verifiera',
    accountHeading: 'Konto',
    profileHeading: 'Profil',
    displayName: 'Visningsnamn',
    language: 'Språk',
    timezone: 'Tidszon',
    theme: 'Tema',
    themes: { system: 'Följ enheten', light: 'Ljust', dark: 'Mörkt' },
    save: 'Spara',
    passwordHeading: 'Lösenord',
    newPassword: 'Nytt lösenord',
    changePassword: 'Byt lösenord',
    totpHeading: 'Tvåstegsverifiering',
    totpOn: 'Tvåstegsverifiering är på.',
    totpOff: 'Lägg till en kod från en autentiseringsapp vid varje inloggning.',
    totpStart: 'Slå på tvåstegsverifiering',
    totpQrAlt: 'QR-kod att skanna med din autentiseringsapp',
    totpSecret: 'Eller ange den här nyckeln',
    totpRemove: 'Stäng av tvåstegsverifiering',
    signOut: 'Logga ut',
    deleteHeading: 'Radera konto',
    deleteLead: 'Ditt konto raderas efter 7 dagar. Du loggas ut direkt och kan kontakta supporten för att ångra dig inom de 7 dagarna.',
    deleteConfirm: 'Skriv DELETE för att bekräfta',
    deleteButton: 'Radera mitt konto',
    results: {
      signInFailed: 'Inloggningen misslyckades. Kontrollera e-post och lösenord, och att din e-postadress är bekräftad.',
      signUpSent: 'Titta i inkorgen: vi har skickat en länk för att bekräfta din e-postadress.',
      resetSent: 'Om ett konto använder adressen har vi skickat en länk för att välja ett nytt lösenord.',
      passwordTooShort: 'Använd minst 12 tecken.',
      passwordChanged: 'Ditt lösenord är bytt.',
      codeRejected: 'Koden fungerade inte. Försök med den aktuella koden.',
      totpRemoved: 'Tvåstegsverifiering är avstängd.',
      saved: 'Sparat.',
      deletionScheduled: 'Ditt konto raderas den {detail}. Du har loggats ut.',
      confirmMismatch: 'Skriv DELETE med versaler.',
      unavailable: 'Det här är tillfälligt otillgängligt. Försök igen om några minuter.',
      failed: 'Något gick fel. Försök igen.',
    },
  },
};

export function accountMessages(locale: Locale): AccountMessages {
  return MESSAGES[locale];
}
