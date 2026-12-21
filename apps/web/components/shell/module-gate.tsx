'use client';

import type { ModuleKey } from '@qmath/modules';
import type { ReactNode } from 'react';
import type { Locale } from '../../i18n/config';
import { isAvailable, maintenanceMessage } from './client-config';
import type { ShellMessages } from './messages';
import { useConfigSettled, useModuleStatuses } from './module-status';

type GateMessages = Pick<ShellMessages, 'maintenanceHeading' | 'maintenanceBody'>;

/** Shows the module's maintenance state instead of its UI when it is flagged off or in maintenance (FR-ADM-06). */
export function ModuleGate({ module, locale, messages, children }: { module: ModuleKey; locale: Locale; messages: GateMessages; children: ReactNode }) {
  const statuses = useModuleStatuses();
  // Nothing until the config settles, so a module flagged off never mounts (and calls its API) first.
  if (!useConfigSettled()) return null;
  if (isAvailable(statuses, module)) return children;
  return (
    <div role="status" className="qm-notice">
      <h2>{messages.maintenanceHeading}</h2>
      <p>{maintenanceMessage(statuses, module, locale, messages.maintenanceBody)}</p>
    </div>
  );
}
