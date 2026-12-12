export function SignOut({ label }: { label: string }) {
  return (
    <form method="post" action="/auth/signout">
      <button type="submit">{label}</button>
    </form>
  );
}
