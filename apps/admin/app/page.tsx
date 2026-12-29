import Link from 'next/link';

const SHELL = {
  en: { heading: 'Formla admin console', lead: 'Sign in with multi-factor authentication to continue.', signIn: 'Sign in' },
  sv: { heading: 'Formla administrationskonsol', lead: 'Logga in med flerfaktorsautentisering för att fortsätta.', signIn: 'Logga in' },
} as const;

export default function AdminHome() {
  return (
    <main className="qa-page">
      {(['en', 'sv'] as const).map((lang) => (
        <section key={lang} lang={lang}>
          <h1>{SHELL[lang].heading}</h1>
          <p>{SHELL[lang].lead}</p>
          <Link href="/sign-in">{SHELL[lang].signIn}</Link>
        </section>
      ))}
    </main>
  );
}
