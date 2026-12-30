import { requestSignInLink } from '../../../components/console/actions';
import { requestMessages } from '../../../components/console/messages';

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ sent?: string }> }) {
  const [{ sent }, { m }] = await Promise.all([searchParams, requestMessages()]);
  return (
    <main className="qa-page">
      <h1>{m.signInHeading}</h1>
      <p>{m.signInLead}</p>
      {sent === '1' ? <p role="status">{m.linkSent}</p> : null}
      <form action={requestSignInLink} className="qa-form">
        <label htmlFor="email">{m.email}</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <button type="submit">{m.sendLink}</button>
      </form>
    </main>
  );
}
