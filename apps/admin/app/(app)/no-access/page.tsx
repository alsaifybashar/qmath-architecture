import { requestMessages } from '../../../components/console/messages';
import { SignOut } from '../../../components/console/sign-out';

export default async function NoAccessPage() {
  const { m } = await requestMessages();
  return (
    <main className="qa-page">
      <h1>{m.noAccessHeading}</h1>
      <p>{m.noAccessBody}</p>
      <SignOut label={m.signOut} />
    </main>
  );
}
