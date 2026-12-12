import type { ReactNode } from 'react';
import { ConsoleNav } from '../../../components/console/console-nav';
import { requestMessages } from '../../../components/console/messages';
import { requireAdmin } from '../../../components/console/require-admin';
import { visibleSections } from '../../../components/console/sections';
import { SignOut } from '../../../components/console/sign-out';

/** Only an `aal2` session with an `admin.admins` row gets past `requireAdmin`; the nav follows the admin's roles. */
export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const [{ groups }, { m }] = await Promise.all([requireAdmin(), requestMessages()]);
  const items = visibleSections(groups).map((key) => ({ href: `/${key}`, text: m.sections[key] }));
  return (
    <>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
        <strong>{m.consoleName}</strong>
        <SignOut label={m.signOut} />
      </header>
      <div className="qa-shell">
        <ConsoleNav label={m.mainNav} items={items} />
        <main style={{ flex: 1 }}>{children}</main>
      </div>
    </>
  );
}
