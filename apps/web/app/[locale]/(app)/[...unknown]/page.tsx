import { notFound } from 'next/navigation';
import { notFoundMetadata } from '../../../../components/shell/not-found';

// Next takes the title from the page, not from not-found.tsx.
export const generateMetadata = notFoundMetadata;

/** Next renders `(app)/not-found.tsx` only from a matched route, so this one matches every address no page has. */
export default function UnknownPage(): never {
  notFound();
}
