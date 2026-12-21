'use client';

import type { ModuleKey } from '@qmath/modules';
import type { ReactNode } from 'react';
import type { Locale } from '../../i18n/config';
import { isAvailable, maintenanceMessage } from './client-config';
import type { ShellMessages } from './messages';
import { LAUNCH_SWITCHED, useConfigSettled, useModuleStatuses } from './module-status';

type GateMessages = Pick<ShellMessages, 'maintenanceHeading' | 'maintenanceBody'>;

/** Shows the module's maintenance state instead of its UI when it is flagged off or in maintenance (FR-ADM-06). */
export function ModuleGate({ module, locale, messages, children }: { module: ModuleKey; locale: Locale; messages: GateMessages; children: ReactNode }) {
  const statuses = useModuleStatuses();
  // A launch-switched module waits for the config, so while flagged off it never mounts (and calls its API) first.
  if (!useConfigSettled() && LAUNCH_SWITCHED.has(module)) return null;
  if (isAvailable(statuses, module)) return children;
  return (
    <div role="status" className="qm-notice">
      <h2>{messages.maintenanceHeading}</h2>
      <p>{maintenanceMessage(statuses, module, locale, messages.maintenanceBody)}</p>
    </div>
  );
}
