import type { Locale } from '../../i18n/config';
import type { ShownKind } from './notification-preferences';

export type ResultKey =
  | 'signInFailed'
  | 'confirmationSent'
  | 'resetSent'
  | 'passwordTooShort'
  | 'passwordsDiffer'
  | 'detailsInvalid'
  | 'passwordChanged'
  | 'codeRejected'
  | 'saved'
  | 'nameBlank'
  | 'deletionScheduled'
  | 'confirmMismatch'
  | 'exportRequested'
  | 'exportInProgress'
  | 'unavailable'
  | 'failed';

export type Provider = 'google' | 'azure' | 'apple';

export interface AccountMessages {
  languageName: string;
  signInHeading: string;
  reauthLead: string;
  linkFailed: string;
  resendHeading: string;
  resend: string;
  email: string;
  password: string;
  passwordHint: string;
  passwordLongEnough: string;
  repeatPassword: string;
  passwordsMatch: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  university: string;
  studyYear: string;
  choose: string;
  year: string;
  yearLast: string;
  program: string;
  signIn: string;
  noAccount: string;
  createOne: string;
  signUpHeading: string;
  signUp: string;
  signUpLead: string;
  signInLead: string;
  checkEmailHeading: string;
  checkEmailLead: string;
  forgotLead: string;
  resetHeading: string;
  resetLead: string;
  authLinkHeading: string;
  authLinkSignInLead: string;
  authLinkResetLead: string;
  completeProfileHeading: string;
  completeProfileLead: string;
  setupMfaHeading: string;
  setupMfaLead: string;
  skipMfa: string;
  continueToApp: string;
  haveAccount: string;
  authLine: string;
  continueWith: string;
  or: string;
  show: string;
  hide: string;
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
  themes: Record<'light' | 'dark' | 'system', string>;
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
  exportHeading: string;
  exportLead: string;
  exportRequest: string;
  exportListHeading: string;
  exportNone: string;
  exportRequestedAt: string;
  exportStatus: Record<'PENDING' | 'PROCESSING' | 'READY' | 'EXPIRED' | 'FAILED', string>;
  exportStillWorking: string;
  exportRefresh: string;
  exportDownload: string;
  exportAvailableUntil: string;
  exportDownloadFailed: string;
  exportListUnavailable: string;
  notificationsHeading: string;
  notificationsLead: string;
  notificationsLoading: string;
  notificationsUnavailable: string;
  notificationKinds: Record<ShownKind, string>;
  notificationsSave: string;
  results: Record<ResultKey, string>;
}

const MESSAGES: Record<Locale, AccountMessages> = {
  en: {
    languageName: 'English',
    signInHeading: 'Sign in',
    signInLead: 'Welcome back. Pick up where you left off.',
    reauthLead: 'For your safety, sign in again to continue.',
    linkFailed: 'The sign-in was not completed. If you opened a link from an email: it works once, for a limited time, and only in the browser where you asked for it. Your email address may already be confirmed, so try to sign in first.',
    resendHeading: 'Need a new confirmation link?',
    resend: 'Send a new link',
    email: 'Email',
    password: 'Password',
    passwordHint: 'At least 12 characters',
    passwordLongEnough: 'Long enough',
    repeatPassword: 'Repeat password',
    passwordsMatch: 'The passwords match',
    firstName: 'First name',
    lastName: 'Last name',
    dateOfBirth: 'Date of birth',
    university: 'University',
    studyYear: 'Year of study',
    choose: 'Choose',
    year: 'Year',
    yearLast: 'Year 6 or later',
    program: 'Programme',
    signIn: 'Sign in',
    noAccount: 'No account yet?',
    createOne: 'Create one',
    signUpHeading: 'Create an account',
    signUp: 'Create account',
    signUpLead: 'A few details, then you can start learning.',
    checkEmailHeading: 'Check your email',
    checkEmailLead: 'We sent a confirmation link. Open it in this browser to finish creating your account.',
    forgotLead: 'Enter your email and we will send a link to set a new password.',
    resetHeading: 'Set a new password',
    resetLead: 'Choose a new password for your account.',
    authLinkHeading: 'This link did not work',
    authLinkSignInLead: 'We could not finish signing you in. Please try again.',
    authLinkResetLead: 'This password reset link expired or was already used. Request a new one below.',
    completeProfileHeading: 'Tell us about you',
    completeProfileLead: 'We need this once. You can change it later in Account.',
    setupMfaHeading: 'Secure your account',
    setupMfaLead: 'Add an authenticator app for an extra sign-in step. You can also do this later in Account.',
    skipMfa: 'Skip for now',
    continueToApp: 'Continue to Formla',
    haveAccount: 'Already have an account?',
    authLine: 'Mathematics you understand, one step at a time.',
    continueWith: 'Continue with',
    or: 'or',
    show: 'Show',
    hide: 'Hide',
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
    theme: 'Appearance',
    themes: { light: 'Light', dark: 'Dark', system: 'Same as my device' },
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
    exportHeading: 'Download my data',
    exportLead: 'Get a copy of the personal data Formla keeps about you, as a ZIP file of JSON files. Making it can take a few minutes. You can download it for 7 days.',
    exportRequest: 'Request my data',
    exportListHeading: 'Your requests',
    exportNone: 'You have not requested your data yet.',
    exportRequestedAt: 'Requested {date}',
    exportStatus: {
      PENDING: 'Waiting to start',
      PROCESSING: 'Being prepared',
      READY: 'Ready to download',
      EXPIRED: 'Expired. Request your data again to get a new copy.',
      FAILED: 'This copy could not be made. Request your data again.',
    },
    exportStillWorking: 'This is taking longer than usual. Check again later.',
    exportRefresh: 'Check again',
    exportDownload: 'Download',
    exportAvailableUntil: 'Available until {date}',
    exportDownloadFailed: 'The download could not start. Try again.',
    exportListUnavailable: 'Your requests cannot be shown right now. Try again in a few minutes.',
    notificationsHeading: 'Email notifications',
    notificationsLead: 'Choose what we send you by email. Your inbox in Formla does not change. We always email you about your account itself, for example when your data is ready.',
    notificationsLoading: 'Loading your choices…',
    notificationsUnavailable: 'Your email choices cannot be shown right now. Try again in a few minutes.',
    notificationKinds: {
      reminders: 'Reminders from your planner and about your streak',
      digest: 'Your plan for the day, on days when something is due',
      examResults: 'Exam results',
    },
    notificationsSave: 'Save email choices',
    results: {
      signInFailed: 'Sign-in failed. Check your email and password, and that your email address is confirmed.',
      confirmationSent: 'If an account with that address is waiting to be confirmed, we sent it a new link. Open it in this browser.',
      resetSent: 'If an account uses that address, we sent it a link to set a new password.',
      passwordTooShort: 'Use at least 12 characters.',
      passwordsDiffer: 'The passwords do not match',
      detailsInvalid: 'Fill in every field, with a date of birth that is not in the future.',
      passwordChanged: 'Your password was changed.',
      codeRejected: 'That code did not work. Try the current code.',
      saved: 'Saved.',
      nameBlank: 'The display name has only spaces. Write a name and save again.',
      deletionScheduled: 'Your account will be deleted on {detail}. You have been signed out.',
      confirmMismatch: 'Type DELETE in capital letters.',
      exportRequested: 'We are preparing your data. This page shows when it is ready.',
      exportInProgress: 'An export is already in progress. Wait for it to finish.',
      unavailable: 'This is temporarily unavailable. Try again in a few minutes.',
      failed: 'Something went wrong. Try again.',
    },
  },
  sv: {
    languageName: 'Svenska',
    signInHeading: 'Logga in',
    signInLead: 'Välkommen tillbaka. Fortsätt där du slutade.',
    reauthLead: 'Logga in igen för att fortsätta. Det skyddar ditt konto.',
    linkFailed: 'Inloggningen slutfördes inte. Om du öppnade en länk från ett mejl: den fungerar en gång, under en begränsad tid och bara i den webbläsare där du bad om den. Din e-postadress kan redan vara bekräftad, så prova att logga in först.',
    resendHeading: 'Behöver du en ny bekräftelselänk?',
    resend: 'Skicka en ny länk',
    email: 'E-post',
    password: 'Lösenord',
    passwordHint: 'Minst 12 tecken',
    passwordLongEnough: 'Tillräckligt långt',
    repeatPassword: 'Upprepa lösenordet',
    passwordsMatch: 'Lösenorden är lika',
    firstName: 'Förnamn',
    lastName: 'Efternamn',
    dateOfBirth: 'Födelsedatum',
    university: 'Universitet eller högskola',
    studyYear: 'Årskurs',
    choose: 'Välj',
    year: 'År',
    yearLast: 'År 6 eller senare',
    program: 'Program',
    signIn: 'Logga in',
    noAccount: 'Inget konto än?',
    createOne: 'Skapa ett',
    signUpHeading: 'Skapa konto',
    signUp: 'Skapa konto',
    signUpLead: 'Några uppgifter, sedan kan du börja lära dig.',
    checkEmailHeading: 'Kontrollera din e-post',
    checkEmailLead: 'Vi har skickat en bekräftelselänk. Öppna den i den här webbläsaren för att skapa ditt konto.',
    forgotLead: 'Ange din e-postadress så skickar vi en länk för att välja ett nytt lösenord.',
    resetHeading: 'Välj ett nytt lösenord',
    resetLead: 'Välj ett nytt lösenord till ditt konto.',
    authLinkHeading: 'Länken fungerade inte',
    authLinkSignInLead: 'Vi kunde inte slutföra inloggningen. Försök igen.',
    authLinkResetLead: 'Länken för att byta lösenord har gått ut eller har redan använts. Begär en ny nedan.',
    completeProfileHeading: 'Berätta om dig',
    completeProfileLead: 'Vi behöver det här en gång. Du kan ändra det senare under Konto.',
    setupMfaHeading: 'Skydda ditt konto',
    setupMfaLead: 'Lägg till en autentiseringsapp som ett extra steg vid inloggning. Du kan också göra det senare under Konto.',
    skipMfa: 'Hoppa över tills vidare',
    continueToApp: 'Fortsätt till Formla',
    haveAccount: 'Har du redan ett konto?',
    authLine: 'Matematik du förstår, ett steg i taget.',
    continueWith: 'Fortsätt med',
    or: 'eller',
    show: 'Visa',
    hide: 'Dölj',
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
    theme: 'Utseende',
    themes: { light: 'Ljust', dark: 'Mörkt', system: 'Som min enhet' },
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
    exportHeading: 'Ladda ned mina uppgifter',
    exportLead: 'Få en kopia av de personuppgifter Formla har om dig, som en ZIP-fil med JSON-filer. Det kan ta några minuter att ta fram den. Du kan ladda ned den i 7 dagar.',
    exportRequest: 'Begär mina uppgifter',
    exportListHeading: 'Dina begäranden',
    exportNone: 'Du har inte begärt dina uppgifter än.',
    exportRequestedAt: 'Begärd {date}',
    exportStatus: {
      PENDING: 'Väntar på att starta',
      PROCESSING: 'Tas fram',
      READY: 'Klar att ladda ned',
      EXPIRED: 'Har gått ut. Begär dina uppgifter igen för att få en ny kopia.',
      FAILED: 'Kopian kunde inte tas fram. Begär dina uppgifter igen.',
    },
    exportStillWorking: 'Det här tar längre tid än vanligt. Titta igen senare.',
    exportRefresh: 'Kontrollera igen',
    exportDownload: 'Ladda ned',
    exportAvailableUntil: 'Tillgänglig till {date}',
    exportDownloadFailed: 'Nedladdningen kunde inte starta. Försök igen.',
    exportListUnavailable: 'Dina begäranden kan inte visas just nu. Försök igen om några minuter.',
    notificationsHeading: 'Mejlaviseringar',
    notificationsLead: 'Välj vad vi skickar till dig via mejl. Din inkorg i Formla påverkas inte. Vi mejlar alltid om själva kontot, till exempel när dina uppgifter är klara att ladda ned.',
    notificationsLoading: 'Laddar dina val…',
    notificationsUnavailable: 'Dina mejlval kan inte visas just nu. Försök igen om några minuter.',
    notificationKinds: {
      reminders: 'Påminnelser från din planering och om din svit',
      digest: 'Dagens plan, de dagar då något ska vara klart',
      examResults: 'Provresultat',
    },
    notificationsSave: 'Spara mejlval',
    results: {
      signInFailed: 'Inloggningen misslyckades. Kontrollera e-post och lösenord, och att din e-postadress är bekräftad.',
      confirmationSent: 'Om ett konto med adressen väntar på bekräftelse har vi skickat en ny länk. Öppna den i den här webbläsaren.',
      resetSent: 'Om ett konto använder adressen har vi skickat en länk för att välja ett nytt lösenord.',
      passwordTooShort: 'Använd minst 12 tecken.',
      passwordsDiffer: 'Lösenorden är inte lika',
      detailsInvalid: 'Fyll i alla fält, med ett födelsedatum som inte ligger i framtiden.',
      passwordChanged: 'Ditt lösenord är bytt.',
      codeRejected: 'Koden fungerade inte. Försök med den aktuella koden.',
      saved: 'Sparat.',
      nameBlank: 'Visningsnamnet består bara av mellanslag. Skriv ett namn och spara igen.',
      deletionScheduled: 'Ditt konto raderas den {detail}. Du har loggats ut.',
      confirmMismatch: 'Skriv DELETE med versaler.',
      exportRequested: 'Vi tar fram dina uppgifter. Den här sidan visar när de är klara.',
      exportInProgress: 'En export pågår redan. Vänta tills den är klar.',
      unavailable: 'Det här är tillfälligt otillgängligt. Försök igen om några minuter.',
      failed: 'Något gick fel. Försök igen.',
    },
  },
};

export function accountMessages(locale: Locale): AccountMessages {
  return MESSAGES[locale];
}
