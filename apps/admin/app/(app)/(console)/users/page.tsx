import { requireSection } from "../../../../features/ops/admin-call";
import { userMessages } from "../../../../features/users/messages";
import { SearchForm } from "../../../../features/users/search-form";
import "../../../../features/ops/ops.css";

export default async function UsersPage() {
  const { title } = await requireSection("users");
  const m = await userMessages();
  const {
    searchLabel,
    search,
    noMatches,
    moreMatches,
    searchFailed,
    user,
    tier,
    status,
  } = m;
  return (
    <>
      <h1>{title}</h1>
      <SearchForm
        m={{
          searchLabel,
          search,
          noMatches,
          moreMatches,
          searchFailed,
          user,
          tier,
          status,
        }}
      />
    </>
  );
}
