'use client';

import type { ModuleKey } from '@qmath/modules';
import type { ReactNode } from 'react';
import { noteMessages } from '../../features/notes/messages';
import type { Locale } from '../../i18n/config';
import { Pip } from '../mascot/pip';
import { isAvailable, maintenanceMessage } from './client-config';
import type { ShellMessages } from './messages';
import { LAUNCH_SWITCHED, useConfigSettled, useModuleStatuses } from './module-status';
import './pip-card.css';

type GateMessages = Pick<ShellMessages, 'maintenanceHeading' | 'maintenanceBody'>;

/**
 * Two modules on one page can be down with the same words: the card right after an equal one is hidden.
 * As a new function on every render, so that it is looked at again when the first module is back.
 */
function hideRepeat(card: HTMLElement | null) {
  if (card) card.hidden = card.previousElementSibling?.textContent === card.textContent;
}

/** Shows the module's maintenance state instead of its UI when it is flagged off or in maintenance (FR-ADM-06). */
export function ModuleGate({ module, locale, messages, children }: { module: ModuleKey; locale: Locale; messages: GateMessages; children: ReactNode }) {
  const statuses = useModuleStatuses();
  // A launch-switched module waits for the config, so while flagged off it never mounts (and calls its API) first.
  if (!useConfigSettled() && LAUNCH_SWITCHED.has(module)) return null;
  if (isAvailable(statuses, module)) return children;
  return (
    <div role="status" ref={(card) => hideRepeat(card)} className="qm-card qm-pip-card">
      <Pip pose="sad" size={96} />
      <h2>{messages.maintenanceHeading}</h2>
      <p>{maintenanceMessage(statuses, module, locale, messages.maintenanceBody)}</p>
      <a className="qm-button qm-button-secondary" href={`/${locale}/courses`}>
        {noteMessages(locale).toCourses}
      </a>
    </div>
  );
}
