import type { ReactNode } from 'react';
import '../../../features/account/account.css';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <div className="qm-panel qm-auth">{children}</div>;
}
