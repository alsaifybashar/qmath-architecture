import type { Locale } from '../../i18n/config';
import { consentMessages } from '../consent/messages';

export const LEGAL_KINDS = ['privacy', 'terms', 'cookies'] as const;
export type LegalKind = (typeof LEGAL_KINDS)[number];

/** A paragraph, or a list when it is an array. */
export type Block = string | readonly string[];
export interface LegalDocument {
  title: string;
  sections: readonly { heading: string; blocks: readonly Block[] }[];
}

// Draft — to be approved (README §11.3–§11.6, docs/operations/retention.md). The bracketed facts are for the controller to fill in.
const CONTROLLER = '[Controller: legal name and organisation number]';
const ADDRESS = '[Postal address]';
const CONTACT = '[Privacy contact email]';
const DPO = '[Data protection officer: name and email]';
export const EFFECTIVE = '[Effective date]';
// docs/operations/retention.md: plan defaults, not yet confirmed in the dashboards.
const LOG_RETENTION = '[Log retention: to be confirmed by the DPO]';

const en: Record<LegalKind, LegalDocument> = {
  privacy: {
    title: 'Privacy policy',
    sections: [
      {
        heading: 'Who is responsible',
        blocks: [
          `${CONTROLLER}, ${ADDRESS}, is the controller for the personal data processed in Formla. Contact us at ${CONTACT}. Our data protection officer is ${DPO}.`,
        ],
      },
      {
        heading: 'What we process and why',
        blocks: [
          [
            'Your account: email address, first and last name, display name, sign-in details (a password or, when it is offered, sign-in with Google, Microsoft or Apple), language, time zone and theme. We need them to give you an account (contract).',
            'About you and your studies: date of birth, university, programme and year of study. We use them to understand who uses Formla and to adapt the content to those students (legitimate interest in content that suits our students). We ask for them when you create your account, and you can change them in Account.',
            'Your learning: lesson progress, exercise answers with the time you spent on each one (only while the page was open on screen) and how many hints you opened, exam attempts and their feedback, study plans, your study island for each week, your daily goal and your focus sessions (when each one started and ended, and the topic if you chose one). We need them to teach you and show your progress (contract).',
            'Your notes and bookmarks in lessons: the text of each note (up to 4,000 characters) and which lessons you have bookmarked, each linked to the lesson. A note is free text, so do not write about other people in it. Other students and staff cannot see your notes in the app; we read them only to return, export or delete them. We keep them to show them to you again (contract).',
            'Your marks in the books of the library: highlights (marked as Important, Unsure or Understood, with their place and up to 500 characters of the marked text), comments (up to 4,000 characters), bookmarks and the last section you opened in each book, with the times when you made or last changed them. A comment is free text, so do not write about other people in it. Other students and staff cannot see any of this in the app; we read it only to return, export or delete it. We keep it to show it to you again (contract).',
            'Questions to the AI tutor, when the tutor is offered: the text, with email addresses, phone numbers, bank account numbers and personal identity numbers removed before it is stored (contract).',
            'Payments, when subscriptions are offered: Stripe handles your card details; we keep a minimised reference to each invoice (contract and bookkeeping law).',
            'Your consent choices: what you allowed and when (legal obligation to prove consent).',
            'With your consent only: usage analytics and device information under a pseudonym, and news by email. You can withdraw consent at any time under Privacy settings.',
            'Security and operations: technical logs, from which email addresses, names, tutor questions, answers and access tokens are removed, and an audit log of what our administrators do (legitimate interest in keeping the service secure).',
          ],
          'We do not sell personal data and do not use it for advertising.',
        ],
      },
      {
        heading: 'Not switched on yet: the map of who is studying now',
        blocks: [
          'We plan to show, on the page of a course, how many others are studying it right now. We collect none of this until it is switched on. This happens only after our data protection officer has approved it.',
          'Once it is switched on, we save which course you have open and when, and delete it within two hours. Others see only a rounded number, and no number at all below 10. They never see your name or that it is you.',
          'If you choose it on your account page, we also count you at your university when you are on its network. We work out the university from your IP address and do not save the address. You can turn this off at any time, and the university is then removed at once. Where the dots on the map walk is made up. Legal basis: your consent for the university; for the number of students [to be decided by the data protection officer].',
        ],
      },
      {
        heading: 'Not switched on yet: how sure you are, what went wrong and time in exams',
        blocks: [
          'We plan to add three things that help you see what to practise. We collect none of them until they are switched on. This happens only after our data protection officer has approved it.',
          [
            'How sure you are: when you answer an exercise, you can say whether you are sure or unsure. This question is optional.',
            'What went wrong: after a wrong answer to an exercise, you can say whether it was a slip, whether you did not know the method or whether you misread the question. This question is optional, and you can change or take back what you said.',
            'Time per exam question: how many seconds each question is on your screen while the exam page is visible. We do not ask you about this. The time is measured automatically, without a tap.',
          ],
          'Once they are switched on, we use them to show you simple counts from your own work, such as a topic where you were often sure but wrong, or the exam questions that took you the most time. What you say in the two questions can also change what we suggest you do next. None of the three changes a grade, your points or an exam result.',
          // ADR-0065 (Proposed): contract or consent is an open question for the DPO.
          'They are saved with the answer they belong to and are included when you export your data. They are deleted with your account at the latest. Other students and staff cannot see them in the app. Legal basis: [to be decided by the data protection officer].',
        ],
      },
      {
        heading: 'Pseudonymous analytics',
        blocks: [
          'Analytics events carry a random ID that cannot be derived from your account. Only the analytics part of Formla can link it to you, and deleting that link makes the analytics data anonymous.',
        ],
      },
      {
        heading: 'Where your data is processed',
        blocks: [
          'Formla runs in the EU: the application and database in Frankfurt (Germany), backups and the audit copy in Stockholm (Sweden), and the AI tutor through Amazon Bedrock in the EU.',
        ],
      },
      {
        heading: 'Who processes data for us',
        blocks: [
          [
            'Vercel (hosting) and Supabase (database, sign-in and file storage), in Frankfurt.',
            'Amazon Web Services (AI tutor in the EU, backups and audit copy in Stockholm).',
            'Resend (email) and Sentry (error reports, scrubbed of personal data, EU region).',
            'Stripe Payments Europe (payments), which is also an independent controller for fraud prevention.',
            'Google, Microsoft and Apple, when sign-in with them is offered: independent controllers if you use it.',
          ],
          'Our processors are bound by data processing agreements. Where a provider may reach data from outside the EU for support, the EU standard contractual clauses apply.',
        ],
      },
      {
        heading: 'How long we keep data',
        blocks: [
          [
            'Account, profile and learning data: as long as you have an account. We may delete accounts after a long period of inactivity; we will tell you first.',
            'An account that you never confirm by email: 30 days after we last sent you a link.',
            'Notes and bookmarks: as long as you have an account, also for a lesson we later unpublish. When you delete a note or remove a bookmark, it is deleted.',
            'Marks in books and the last section read: as long as you have an account, also when a book gets a new edition. When you remove a mark, it is deleted with its comment.',
            'Completed study plan items: 12 months.',
            'AI tutor questions and answers: 180 days.',
            'Raw analytics events and device information: 30 days. Pseudonymous analytics: 24 months. Anonymous statistics about at least ten people may be kept.',
            'In-app notifications: 90 days.',
            'Invoice references: 7 years, as bookkeeping law requires.',
            `Technical logs: ${LOG_RETENTION}. Backups: up to 35 days.`,
            'Data exports you request: 7 days.',
          ],
        ],
      },
      {
        heading: 'Your rights',
        blocks: [
          [
            'Access and portability: request an export of your data in the app. You get a ZIP file with JSON, including your notes, bookmarks and marks in books, and an explanation in English and Swedish, available to download for 7 days.',
            'Erasure: delete your account in the app. To cancel, contact us within 7 days; after that every part of Formla deletes your data, including your notes, bookmarks and marks in books, within 30 days of your request. Data that has to be kept by law, such as invoice references, is kept minimised.',
            'Rectification, restriction and objection: contact us.',
            'Withdraw consent at any time under Privacy settings. It takes effect at once on your device.',
          ],
          `You can complain to the Swedish Authority for Privacy Protection (IMY), imy.se. We would be glad if you contacted us first at ${CONTACT}.`,
        ],
      },
      {
        heading: 'Changes',
        blocks: [`This policy applies from ${EFFECTIVE}. If we change it, we tell you in the app before the change applies.`],
      },
    ],
  },
  terms: {
    title: 'Terms of use',
    sections: [
      {
        heading: 'The service',
        blocks: [
          `Formla is a maths-learning service with lessons, exercises and exams in English and Swedish, provided by ${CONTROLLER}, ${ADDRESS}. These terms apply when you create an account or use the service.`,
        ],
      },
      {
        heading: 'Your account',
        blocks: [
          [
            'Give a working email address and keep your sign-in details to yourself. You are responsible for what is done with your account.',
            'Tell us at once if you think someone else has used your account.',
            'You can delete your account at any time in the app.',
          ],
        ],
      },
      {
        heading: 'Fair use',
        blocks: [
          [
            'Use Formla for your own learning. Do not try to get around access limits, read other people’s data or disturb the service.',
            'Do not use Formla to cheat in exams or assessments outside Formla.',
            'Do not copy or republish lessons, exercises or exams without our permission.',
          ],
          'We may suspend an account that breaks these rules. We tell you why unless the law or security prevents it.',
        ],
      },
      {
        heading: 'Content and AI',
        blocks: [
          'We work to keep lessons, solutions and grading correct, but mistakes can happen. Results in Formla are for practice and are not official grades. When the AI tutor is offered, its answers are generated by AI and may be wrong: check them against the lesson.',
        ],
      },
      {
        heading: 'Price',
        blocks: ['Formla is free to use. If we introduce paid plans, we tell you in advance; paid features will need your explicit purchase.'],
      },
      {
        heading: 'Availability and liability',
        blocks: [
          'We aim to keep Formla available, but parts of it may be under maintenance or unavailable. To the extent the law allows, we are not liable for indirect loss. Nothing in these terms limits your rights as a consumer.',
        ],
      },
      {
        heading: 'Personal data',
        blocks: ['How we handle personal data is described in the privacy policy.'],
      },
      {
        heading: 'Changes and law',
        blocks: [
          `These terms apply from ${EFFECTIVE}. We tell you in the app before a change applies. Swedish law applies. Questions: ${CONTACT}.`,
        ],
      },
    ],
  },
  cookies: {
    title: 'Cookies and local storage',
    sections: [
      {
        heading: 'What we store on your device',
        blocks: [
          'Formla uses a few cookies and browser storage entries. Those needed to run the service are always set; nothing else is stored or sent before you choose in the consent banner. We use no third-party advertising or tracking cookies.',
        ],
      },
      {
        heading: 'Always needed',
        blocks: [
          [
            'Sign-in cookies (sb-…-auth-token): keep you signed in. Set by our sign-in provider Supabase, removed when you sign out.',
            'Link cookies (sb-…-code-verifier): connect a link we email you, or a sign-in with another provider, to this browser. Removed when you sign out, and after 400 days at the latest.',
            'Access cookie (__Host-qm_ent): records for up to 24 hours which content your account may open.',
            'Appearance cookie (qm-theme): remembers light, dark or your device setting. Set when you change it in your account, and when you sign in if light or dark is saved in your account. It stays for one year, or until someone who has neither saved signs in here.',
            'Island pause (qm-island-paused in local storage): remembers that you paused the movement of the island. Set when you press the pause button, and removed when you press it again.',
            'Your consent choice (qm:consent in local storage): remembers your choice, so the banner does not ask again. It stays until you delete site data in your browser.',
            'A mark that our server does not have your consent choice yet (qm:consent:unsynced in session storage): so that we send it again. Removed when the server has recorded or refused it, or when the tab closes.',
            'Starting and submitting an exam (qm:idem:start and qm:idem:submit in session storage): a random number, so that a second try does not count twice. Removed when the tab closes, or earlier.',
            'Exercise answers you have not sent (qm:exam:exercise in local storage): what you typed, when, your account ID and, for a question with random numbers, the number of its draw, to show it again if the page closes. Removed when you send the answer or empty the field.',
            'Exam answers we have not confirmed (qm:exam:unsent in local storage): what you typed, when, and the ID of the exam attempt, to send it later. Removed when we have saved it or have a newer answer, when you empty the field before we have saved an answer, or when you press “I have read this” on the result page.',
            'Practice sets (qm:exam:practice in local storage): the IDs of the exercises in your last set for each course and topic, the ID of each attempt, your results, feedback and solutions with times, for a question with random numbers its text and the number of its draw, and your account ID, to show the set again. Replaced by your next set.',
            'The review (qm:exam:practice:review in local storage): the same as a practice set, also the text of a question with random numbers, with its day and topics. When you open the dashboard or the review on a later day, only the IDs of the exercises, your account ID and the time when the entry was last stored are kept.',
            'Notes, marks and comments you have not saved (qm:note: in session storage): the text you typed, the version it was written on, your account ID and the lesson, to show it again if the page reloads. For a mark in a book, the entry holds the marked text, its place and its type instead of the lesson. Removed when you save or discard it and when the tab closes, but the browser can bring it back when you reopen the tab. Also removed in that tab when you sign out or ask us to delete your account, and at the latest when someone else signs in and opens a lesson, a section of a book or the notes page in that tab. Other tabs and devices are not reached.',
            'Text size in books (qm:book-size in local storage): the size you chose. Set when you change it, and kept until you delete site data in your browser.',
            'Your search in the library and your place in a book (in your browser’s history, the search words also in the page’s address): so that Back and reload show the same again. While the search words are in the address, they are sent to us with requests from the page, for example when you open a result or reload. The entries stay until your browser removes them or you clear its history.',
            'Finished lessons that could not be saved (qm:progress in local storage): the lesson, your study time, your account ID and when it happened, until we have saved them. The entry stays on this device. It is removed once it is saved or can no longer be saved, when, on this device, you sign out or ask us to delete your account, at the latest when someone else signs in and opens a course, or when you open a course after 7 days.',
          ],
          'For exercise answers, exam answers, practice sets and the review:',
          [
            'There is no time limit.',
            'They are removed from this device when, on this device, you sign out or ask us to delete your account.',
            'When someone else signs in here, all except exam answers are removed when that person opens exercises, and at the latest when they open the dashboard.',
            'Exam answers stay then, but only you can open your exam.',
            'We use the account ID only to see whose an entry is.',
          ],
        ],
      },
      {
        heading: 'Only with your consent',
        blocks: [
          [
            'Usage analytics: which pages and features are used, linked to a random ID for the browser tab (qm:sid in session storage, removed when the tab closes) and a pseudonym.',
            `Device information: ${consentMessages('en').deviceSignalsHint}`,
            'A mark that device information was sent (qm:dev in session storage): so that it is sent once. Removed when the tab closes.',
          ],
        ],
      },
      {
        heading: 'Your choice',
        blocks: [
          'Change or withdraw your consent at any time under Privacy settings at the bottom of every page. You can also delete cookies and site data in your browser; you will then be signed out.',
          `This page applies from ${EFFECTIVE}.`,
        ],
      },
    ],
  },
};

const sv: Record<LegalKind, LegalDocument> = {
  privacy: {
    title: 'Integritetspolicy',
    sections: [
      {
        heading: 'Vem som ansvarar',
        blocks: [
          `${CONTROLLER}, ${ADDRESS}, är personuppgiftsansvarig för personuppgifterna som behandlas i Formla. Kontakta oss på ${CONTACT}. Vårt dataskyddsombud är ${DPO}.`,
        ],
      },
      {
        heading: 'Vad vi behandlar och varför',
        blocks: [
          [
            'Ditt konto: e-postadress, för- och efternamn, visningsnamn, inloggningsuppgifter (ett lösenord eller, när det erbjuds, inloggning med Google, Microsoft eller Apple), språk, tidszon och tema. Vi behöver dem för att ge dig ett konto (avtal).',
            'Om dig och dina studier: födelsedatum, universitet eller högskola, program och årskurs. Vi använder dem för att förstå vilka som använder Formla och för att anpassa innehållet efter dem (berättigat intresse av innehåll som passar våra studenter). Vi frågar efter dem när du skapar kontot, och du kan ändra dem under Konto.',
            'Ditt lärande: framsteg i lektioner, svar på övningar med tiden du la på varje (bara medan sidan var öppen på skärmen) och hur många ledtrådar du öppnade, provförsök och deras återkoppling, studieplaner, din studieö för varje vecka, ditt dagliga mål och dina fokuspass (när varje pass började och slutade, och ämnet om du valde ett). Vi behöver dem för att undervisa dig och visa dina framsteg (avtal).',
            'Dina anteckningar och bokmärken i lektioner: texten i varje anteckning (högst 4 000 tecken) och vilka lektioner du har bokmärkt, var och en kopplad till sin lektion. En anteckning är fri text, så skriv inte om andra personer i den. Andra elever och personal kan inte se dina anteckningar i appen; vi läser dem bara för att lämna tillbaka, exportera eller radera dem. Vi sparar dem för att visa dem för dig igen (avtal).',
            'Dina markeringar i bibliotekets böcker: understrykningar (märkta Viktigt, Osäker eller Förstått, med plats och högst 500 tecken av den markerade texten), kommentarer (högst 4 000 tecken), bokmärken och det senaste avsnitt du öppnade i varje bok, med tiderna då du gjorde eller senast ändrade dem. En kommentar är fri text, så skriv inte om andra personer i den. Andra elever och personal kan inte se något av detta i appen; vi läser det bara för att lämna tillbaka, exportera eller radera det. Vi sparar det för att visa det för dig igen (avtal).',
            'Frågor till AI-handledaren, när handledaren erbjuds: texten, där e-postadresser, telefonnummer, kontonummer och personnummer tas bort innan den sparas (avtal).',
            'Betalningar, när abonnemang erbjuds: Stripe hanterar dina kortuppgifter; vi sparar en minimerad referens till varje faktura (avtal och bokföringslagen).',
            'Dina samtyckesval: vad du tillät och när (rättslig förpliktelse att kunna visa samtycke).',
            'Endast med ditt samtycke: användningsstatistik och enhetsinformation under pseudonym, samt nyheter via e-post. Du kan när som helst återkalla samtycket under Integritetsinställningar.',
            'Säkerhet och drift: tekniska loggar, där e-postadresser, namn, frågor till handledaren, svar och åtkomsttoken tas bort, och en granskningslogg över vad våra administratörer gör (berättigat intresse av att hålla tjänsten säker).',
          ],
          'Vi säljer inte personuppgifter och använder dem inte för reklam.',
        ],
      },
      {
        heading: 'Inte påslaget än: kartan över vilka som pluggar nu',
        blocks: [
          'Vi planerar att på en kurs sida visa hur många andra som pluggar den just nu. Vi samlar inte in något av detta förrän det är påslaget. Det sker först när vårt dataskyddsombud har godkänt det.',
          'När det är påslaget sparar vi vilken kurs du har öppen och när, och raderar det inom två timmar. Andra ser bara ett avrundat antal, och inget antal alls under 10. De ser aldrig ditt namn eller att det är du.',
          'Om du väljer det på din kontosida räknar vi dig också vid ditt universitet när du är på dess nätverk. Vi tar reda på universitetet från din IP-adress och sparar inte adressen. Du kan stänga av det när som helst, och då tas universitetet bort direkt. Var prickarna på kartan går är påhittat. Rättslig grund: ditt samtycke för universitetet; för antalet studenter [beslutas av dataskyddsombudet].',
        ],
      },
      {
        heading: 'Inte påslaget än: hur säker du är, vad som gick fel och tid på prov',
        blocks: [
          'Vi planerar att lägga till tre saker som hjälper dig att se vad du behöver öva på. Vi samlar inte in någon av dem förrän de har slagits på. Det sker först när vårt dataskyddsombud har godkänt det.',
          [
            'Hur säker du är: när du svarar på en övning kan du ange om du är säker eller osäker. Den här frågan är frivillig.',
            'Vad som gick fel: efter ett fel svar på en övning kan du ange om det var ett slarvfel, om du inte kunde metoden eller om du läste frågan fel. Den här frågan är frivillig, och du kan ändra eller ta tillbaka det du har angett.',
            'Tid per provfråga: hur många sekunder varje fråga visas på din skärm medan provsidan är synlig. Vi frågar dig inte om det här. Tiden mäts automatiskt, utan att du trycker på något.',
          ],
          'När de har slagits på använder vi dem för att visa dig enkla sammanräkningar av ditt eget arbete, till exempel ett ämne där du ofta var säker men svarade fel, eller de provfrågor som tog längst tid för dig. Det du anger i de två frågorna kan också ändra vad vi föreslår att du gör härnäst. Ingen av de tre ändrar ett betyg, dina poäng eller ett provresultat.',
          'De sparas tillsammans med svaret de hör till och följer med när du exporterar dina uppgifter. De raderas senast när ditt konto raderas. Andra elever och personal kan inte se dem i appen. Rättslig grund: [beslutas av dataskyddsombudet].',
        ],
      },
      {
        heading: 'Pseudonym statistik',
        blocks: [
          'Statistikhändelser bär ett slumpmässigt ID som inte kan härledas från ditt konto. Bara statistikdelen av Formla kan koppla det till dig, och när kopplingen raderas blir statistiken anonym.',
        ],
      },
      {
        heading: 'Var dina uppgifter behandlas',
        blocks: [
          'Formla körs i EU: applikationen och databasen i Frankfurt (Tyskland), säkerhetskopior och granskningskopian i Stockholm, och AI-handledaren via Amazon Bedrock i EU.',
        ],
      },
      {
        heading: 'Vilka som behandlar uppgifter åt oss',
        blocks: [
          [
            'Vercel (drift) och Supabase (databas, inloggning och fillagring), i Frankfurt.',
            'Amazon Web Services (AI-handledaren i EU, säkerhetskopior och granskningskopia i Stockholm).',
            'Resend (e-post) och Sentry (felrapporter rensade från personuppgifter, EU-region).',
            'Stripe Payments Europe (betalningar), som också är självständigt personuppgiftsansvarig för bedrägeriförebyggande.',
            'Google, Microsoft och Apple, när inloggning med dem erbjuds: självständigt personuppgiftsansvariga om du använder den.',
          ],
          'Våra personuppgiftsbiträden är bundna av biträdesavtal. Där en leverantör kan nå uppgifter utanför EU för support gäller EU:s standardavtalsklausuler.',
        ],
      },
      {
        heading: 'Hur länge vi sparar uppgifter',
        blocks: [
          [
            'Konto, profil och lärandedata: så länge du har ett konto. Vi kan radera konton efter en lång tid utan aktivitet; vi meddelar dig först.',
            'Ett konto som du aldrig bekräftar via e-post: 30 dagar efter att vi senast skickade en länk.',
            'Anteckningar och bokmärken: så länge du har ett konto, också för en lektion som vi senare tar bort från publicering. När du raderar en anteckning eller tar bort ett bokmärke raderas det.',
            'Markeringar i böcker och senast lästa avsnitt: så länge du har ett konto, också när en bok kommer i en ny utgåva. När du tar bort en markering raderas den med sin kommentar.',
            'Avklarade punkter i studieplanen: 12 månader.',
            'Frågor och svar hos AI-handledaren: 180 dagar.',
            'Råa statistikhändelser och enhetsinformation: 30 dagar. Pseudonym statistik: 24 månader. Anonym statistik om minst tio personer kan sparas.',
            'Aviseringar i appen: 90 dagar.',
            'Fakturareferenser: 7 år, enligt bokföringslagen.',
            `Tekniska loggar: ${LOG_RETENTION}. Säkerhetskopior: upp till 35 dagar.`,
            'Dataexporter som du begär: 7 dagar.',
          ],
        ],
      },
      {
        heading: 'Dina rättigheter',
        blocks: [
          [
            'Tillgång och dataportabilitet: begär en export av dina uppgifter i appen. Du får en ZIP-fil med JSON, med dina anteckningar, bokmärken och markeringar i böcker, och en förklaring på svenska och engelska, som går att ladda ner i 7 dagar.',
            'Radering: radera ditt konto i appen. Kontakta oss inom 7 dagar om du vill avbryta; därefter raderar varje del av Formla dina uppgifter, med dina anteckningar, bokmärken och markeringar i böcker, inom 30 dagar från din begäran. Uppgifter som måste sparas enligt lag, som fakturareferenser, sparas minimerade.',
            'Rättelse, begränsning och invändning: kontakta oss.',
            'Återkalla samtycke när som helst under Integritetsinställningar. Det gäller direkt på din enhet.',
          ],
          `Du kan klaga hos Integritetsskyddsmyndigheten (IMY), imy.se. Vi uppskattar om du kontaktar oss först på ${CONTACT}.`,
        ],
      },
      {
        heading: 'Ändringar',
        blocks: [`Policyn gäller från ${EFFECTIVE}. Om vi ändrar den meddelar vi dig i appen innan ändringen börjar gälla.`],
      },
    ],
  },
  terms: {
    title: 'Användarvillkor',
    sections: [
      {
        heading: 'Tjänsten',
        blocks: [
          `Formla är en tjänst för att lära sig matematik med lektioner, övningar och prov på svenska och engelska, som tillhandahålls av ${CONTROLLER}, ${ADDRESS}. Villkoren gäller när du skapar ett konto eller använder tjänsten.`,
        ],
      },
      {
        heading: 'Ditt konto',
        blocks: [
          [
            'Ange en fungerande e-postadress och håll dina inloggningsuppgifter för dig själv. Du ansvarar för det som görs med ditt konto.',
            'Meddela oss direkt om du tror att någon annan har använt ditt konto.',
            'Du kan när som helst radera ditt konto i appen.',
          ],
        ],
      },
      {
        heading: 'Schysst användning',
        blocks: [
          [
            'Använd Formla för ditt eget lärande. Försök inte kringgå åtkomstgränser, läsa andras uppgifter eller störa tjänsten.',
            'Använd inte Formla för att fuska på prov eller examinationer utanför Formla.',
            'Kopiera eller publicera inte lektioner, övningar eller prov utan vårt tillstånd.',
          ],
          'Vi kan stänga av ett konto som bryter mot reglerna. Vi berättar varför om inte lag eller säkerhet hindrar det.',
        ],
      },
      {
        heading: 'Innehåll och AI',
        blocks: [
          'Vi arbetar för att lektioner, lösningar och rättning ska vara korrekta, men fel kan förekomma. Resultat i Formla är för övning och är inte officiella betyg. När AI-handledaren erbjuds skapas dess svar av AI och kan vara fel: kontrollera dem mot lektionen.',
        ],
      },
      {
        heading: 'Pris',
        blocks: ['Formla är gratis att använda. Om vi inför betalda planer meddelar vi det i förväg; betalda funktioner kräver att du uttryckligen köper dem.'],
      },
      {
        heading: 'Tillgänglighet och ansvar',
        blocks: [
          'Vi strävar efter att hålla Formla tillgängligt, men delar kan ha underhåll eller vara otillgängliga. I den utsträckning lagen tillåter ansvarar vi inte för indirekt skada. Inget i villkoren begränsar dina rättigheter som konsument.',
        ],
      },
      {
        heading: 'Personuppgifter',
        blocks: ['Hur vi hanterar personuppgifter beskrivs i integritetspolicyn.'],
      },
      {
        heading: 'Ändringar och lag',
        blocks: [
          `Villkoren gäller från ${EFFECTIVE}. Vi meddelar dig i appen innan en ändring börjar gälla. Svensk lag gäller. Frågor: ${CONTACT}.`,
        ],
      },
    ],
  },
  cookies: {
    title: 'Kakor och lokal lagring',
    sections: [
      {
        heading: 'Vad vi sparar på din enhet',
        blocks: [
          'Formla använder några kakor och poster i webbläsarens lagring. De som behövs för att tjänsten ska fungera sätts alltid; inget annat sparas eller skickas innan du har valt i samtyckesrutan. Vi använder inga reklam- eller spårningskakor från tredje part.',
        ],
      },
      {
        heading: 'Behövs alltid',
        blocks: [
          [
            'Inloggningskakor (sb-…-auth-token): håller dig inloggad. Sätts av vår inloggningsleverantör Supabase och tas bort när du loggar ut.',
            'Länkkakor (sb-…-code-verifier): kopplar en länk som vi mejlar dig, eller en inloggning via en annan leverantör, till den här webbläsaren. Tas bort när du loggar ut, och senast efter 400 dagar.',
            'Åtkomstkaka (__Host-qm_ent): anger i upp till 24 timmar vilket innehåll ditt konto får öppna.',
            'Utseendekaka (qm-theme): kommer ihåg ljust, mörkt eller enhetens inställning. Sätts när du ändrar det i ditt konto, och när du loggar in om ljust eller mörkt är sparat i ditt konto. Den ligger kvar i ett år, eller tills någon som inte har sparat något av dem loggar in här.',
            'Pausad ö (qm-island-paused i lokal lagring): kommer ihåg att du har pausat öns rörelse. Sätts när du trycker på pausknappen och tas bort när du trycker på den igen.',
            'Ditt samtyckesval (qm:consent i lokal lagring): kommer ihåg ditt val så att rutan inte frågar igen. Det ligger kvar tills du raderar webbplatsdata i webbläsaren.',
            'En markering att vår server inte har ditt samtyckesval än (qm:consent:unsynced i sessionslagring): så att vi skickar det igen. Tas bort när servern har registrerat eller nekat det, eller när fliken stängs.',
            'Start och inlämning av prov (qm:idem:start och qm:idem:submit i sessionslagring): ett slumpmässigt nummer, så att ett nytt försök inte räknas två gånger. Tas bort när fliken stängs, eller tidigare.',
            'Svar på övningar som du inte har skickat (qm:exam:exercise i lokal lagring): det du har skrivit, när, ditt konto-ID och, för en fråga med slumpade tal, numret på dess dragning, för att visa det igen om sidan stängs. Tas bort när du skickar svaret eller tömmer fältet.',
            'Provsvar som vi inte har bekräftat (qm:exam:unsent i lokal lagring): det du har skrivit, när, och provförsökets ID, för att skicka det senare. Tas bort när vi har sparat det eller har ett nyare svar, när du tömmer fältet innan vi har sparat ett svar, eller när du trycker på ”Jag har läst det här” på resultatsidan.',
            'Övningsomgångar (qm:exam:practice i lokal lagring): ID:n för övningarna i din senaste omgång för varje kurs och ämne, varje försöks ID, dina resultat, återkoppling och lösningar med tider, för en fråga med slumpade tal dess text och numret på dess dragning, och ditt konto-ID, för att visa omgången igen. Ersätts av din nästa omgång.',
            'Repetitionen (qm:exam:practice:review i lokal lagring): samma som en övningsomgång, också texten i en fråga med slumpade tal, med dess dag och ämnen. När du öppnar översikten eller repetitionen en senare dag sparas bara övningarnas ID:n, ditt konto-ID och tiden då posten senast sparades.',
            'Anteckningar, markeringar och kommentarer som du inte har sparat (qm:note: i sessionslagring): texten du skrev, versionen den skrevs på, ditt konto-ID och lektionen, för att visa den igen om sidan laddas om. För en markering i en bok sparas den markerade texten, var den står och dess typ i stället för lektionen. Tas bort när du sparar eller kastar den och när fliken stängs, men webbläsaren kan ta tillbaka den när du öppnar fliken igen. Tas också bort i den fliken när du loggar ut eller begär att vi raderar ditt konto, och senast när någon annan loggar in och öppnar en lektion, ett avsnitt i en bok eller sidan med anteckningar i den fliken. Andra flikar och enheter påverkas inte.',
            'Textstorlek i böcker (qm:book-size i lokal lagring): storleken du valde. Sparas när du ändrar den och finns kvar tills du raderar webbplatsdata i din webbläsare.',
            'Din sökning i biblioteket och din plats i en bok (i webbläsarens historik, sökorden också i sidans adress): så att Tillbaka och omladdning visar samma sak igen. Så länge sökorden finns i adressen skickas de till oss med anrop från sidan, till exempel när du öppnar en träff eller laddar om. Posterna finns kvar tills webbläsaren tar bort dem eller du rensar historiken.',
            'Avklarade lektioner som inte kunde sparas (qm:progress i lokal lagring): lektionen, din studietid, ditt konto-ID och när det hände, tills vi har sparat dem. Posten ligger på den här enheten. Den tas bort när den har sparats eller inte längre kan sparas, när du på den här enheten loggar ut eller begär att vi raderar ditt konto, senast när någon annan loggar in och öppnar en kurs, eller när du öppnar en kurs efter 7 dagar.',
          ],
          'För svar på övningar, provsvar, övningsomgångar och repetitionen gäller:',
          [
            'Det finns ingen tidsgräns.',
            'De tas bort från den här enheten när du på den här enheten loggar ut eller begär att vi raderar ditt konto.',
            'När någon annan loggar in här tas alla utom provsvar bort när den personen öppnar övningar, och senast när den öppnar översikten.',
            'Provsvar ligger då kvar, men bara du kan öppna ditt prov.',
            'Vi använder konto-ID:t bara för att se vems en post är.',
          ],
        ],
      },
      {
        heading: 'Endast med ditt samtycke',
        blocks: [
          [
            'Användningsstatistik: vilka sidor och funktioner som används, kopplat till ett slumpmässigt ID för webbläsarfliken (qm:sid i sessionslagring, tas bort när fliken stängs) och en pseudonym.',
            `Enhetsinformation: ${consentMessages('sv').deviceSignalsHint}`,
            'En markering att enhetsinformation har skickats (qm:dev i sessionslagring): så att den skickas en gång. Tas bort när fliken stängs.',
          ],
        ],
      },
      {
        heading: 'Ditt val',
        blocks: [
          'Ändra eller återkalla ditt samtycke när som helst under Integritetsinställningar längst ned på varje sida. Du kan också radera kakor och webbplatsdata i webbläsaren; då loggas du ut.',
          `Sidan gäller från ${EFFECTIVE}.`,
        ],
      },
    ],
  },
};

const DOCUMENTS: Record<Locale, Record<LegalKind, LegalDocument>> = { en, sv };

export function legalDocument(locale: Locale, kind: LegalKind): LegalDocument {
  return DOCUMENTS[locale][kind];
}
