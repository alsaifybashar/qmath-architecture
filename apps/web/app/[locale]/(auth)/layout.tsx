import type { ReactNode } from 'react';
import { Pip } from '../../../components/mascot/pip';
import '../../../features/account/account.css';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="qm-panel qm-auth">
      <Pip pose="wave" size={96} />
      {children}
    </div>
  );
}
