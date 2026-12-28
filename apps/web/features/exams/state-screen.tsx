import type { ReactNode } from 'react';
import { Pip, type Pose } from '../../components/mascot/pip';

/** For a button that goes away when it is pressed: the focus stays in the page (the id is of the app layout). */
export const focusContent = () => document.getElementById('qm-content')?.focus({ preventScroll: true });

/** A page with nothing to show but one message and what to do next. */
export function StateScreen({ role, pose = 'idle', text, children }: { role?: 'alert'; pose?: Pose; text: string; children?: ReactNode }) {
  return (
    <div role={role} className="qm-exam-state">
      <Pip pose={pose} size={96} />
      <p>{text}</p>
      {children}
    </div>
  );
}
