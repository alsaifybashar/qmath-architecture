/** The top of a page: where it belongs, then its heading. No element around them: some pages style the `h1` as a direct child of `#qm-content`. */
export function PageTop({ heading, back }: { heading: string; back?: { href: string; label: string } }) {
  return (
    <>
      {back ? (
        <p className="qm-back qm-page-back">
          <a href={back.href}>{back.label}</a>
        </p>
      ) : null}
      <h1>{heading}</h1>
    </>
  );
}
