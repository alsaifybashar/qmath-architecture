import { NotFound } from '../components/shell/not-found';

/** For an address outside every locale, such as `/no-such-file.html`: there is no site header around it. */
export default function RootNotFound() {
  return (
    <main className="qm-main">
      <NotFound />
    </main>
  );
}
