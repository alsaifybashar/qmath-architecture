import { notFound } from 'next/navigation';
import { requestMessages } from '../../../../components/console/messages';
import { requireAdmin } from '../../../../components/console/require-admin';
import { isSectionKey, visibleSections } from '../../../../components/console/sections';

/** One page per section until its view lands; a section outside the admin's roles is a 404, like an unknown one. */
export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const [{ section }, { groups }, { m }] = await Promise.all([params, requireAdmin(), requestMessages()]);
  if (!isSectionKey(section) || !visibleSections(groups).includes(section)) notFound();
  return (
    <>
      <h1>{m.sections[section]}</h1>
      <p className="qa-muted">{m.comingSoon}</p>
    </>
  );
}
