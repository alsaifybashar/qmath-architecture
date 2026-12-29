import type { ReactNode } from 'react';
import { ConsoleNav } from '../../../components/console/console-nav';
import { requestMessages } from '../../../components/console/messages';
import { requireAdmin } from '../../../components/console/require-admin';
import { groupSections, visibleSections } from '../../../components/console/sections';
import { SignOut } from '../../../components/console/sign-out';

/** Only an `aal2` session with an `admin.admins` row gets past `requireAdmin`; the nav follows the admin's roles. */
export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const [{ groups }, { m }] = await Promise.all([requireAdmin(), requestMessages()]);
  const navGroups = groupSections(visibleSections(groups)).map((g) => ({
    key: g.key,
    label: m.navGroups[g.key],
    items: g.sections.map((key) => ({ href: `/${key}`, text: m.sections[key] })),
  }));
  return (
    <div className="qa-shell">
      <aside className="qa-side">
        <div className="qa-brand">
          <span className="qa-mark" aria-hidden="true">F</span>
          <strong>{m.consoleName}</strong>
        </div>
        <ConsoleNav label={m.mainNav} groups={navGroups} />
        <div className="qa-side-foot">
          <SignOut label={m.signOut} />
        </div>
      </aside>
      <main className="qa-main">{children}</main>
    </div>
  );
}
