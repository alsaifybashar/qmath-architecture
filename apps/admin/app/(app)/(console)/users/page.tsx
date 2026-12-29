import { requireSection } from '../../../../features/ops/admin-call';
import { userMessages } from '../../../../features/users/messages';
import { peopleMessages } from '../../../../features/users/people-messages';
import { SearchForm } from '../../../../features/users/search-form';
import { PageHeader } from '../../../../components/ui/ui';
import '../../../../features/ops/ops.css';
import '../../../../features/people.css';

export default async function UsersPage() {
  const { title } = await requireSection('users');
  const [m, v] = await Promise.all([userMessages(), peopleMessages()]);
  const { searchLabel, search, noMatches, moreMatches, searchFailed, user, tier, status } = m;
  return (
    <>
      <PageHeader title={title} />
      <SearchForm m={{ searchLabel, search, noMatches, moreMatches, searchFailed, user, tier, status }} v={v} />
    </>
  );
}
