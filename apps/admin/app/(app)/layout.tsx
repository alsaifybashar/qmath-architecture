import type { ReactNode } from 'react';
import '../../components/console/console.css';
import { requestMessages } from '../../components/console/messages';

export default async function AdminAppLayout({ children }: { children: ReactNode }) {
  const { locale } = await requestMessages();
  return <div lang={locale}>{children}</div>;
}
