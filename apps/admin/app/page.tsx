const SHELL = {
  en: { heading: 'Qmath admin console', lead: 'Sign in with multi-factor authentication to continue.' },
  sv: { heading: 'Qmath administrationskonsol', lead: 'Logga in med flerfaktorsautentisering för att fortsätta.' },
} as const;

export default function AdminHome() {
  return (
    <main>
      {(['en', 'sv'] as const).map((lang) => (
        <section key={lang} lang={lang}>
          <h1>{SHELL[lang].heading}</h1>
          <p>{SHELL[lang].lead}</p>
        </section>
      ))}
    </main>
  );
}
