'use client';

import { WidgetSlot, parseWidget } from '@qmath/render';
import type { Locale } from '../../../i18n/config';
import '@qmath/render/widgets.css';

/** Loaded only for a section that has a figure. A figure that is not understood is left out, not replaced by a message: the text is whole without it. */
export default function Widget({ raw, locale }: { raw: unknown; locale: Locale }) {
  const parsed = parseWidget(raw);
  if (!parsed.ok) throw new Error(`interactive.json: ${parsed.errors.join('; ')}`);
  return <WidgetSlot raw={raw} locale={locale} />;
}
