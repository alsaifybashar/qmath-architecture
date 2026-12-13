'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { PUT as putFlag } from '../../app/api/admin/v1/flags/[flagKey]/route';
import { PUT as putMaintenance } from '../../app/api/admin/v1/maintenance/[module]/route';
import { callAdmin } from './admin-call';
import { untilFromInput } from './format';

const done = (path: string, result: string): never => {
  revalidatePath(path);
  redirect(`${path}?result=${encodeURIComponent(result)}`);
};

/** Server Actions can be called directly: the route they call checks the role, step-up and the body again. */
export async function setFlag(formData: FormData): Promise<void> {
  const flagKey = String(formData.get('flagKey') ?? '');
  const enabled = formData.get('enabled') === 'true';
  const r = await callAdmin(putFlag, `/flags/${encodeURIComponent(flagKey)}`, { method: 'PUT', body: { enabled } }, { params: Promise.resolve({ flagKey }) });
  done('/flags', r.ok ? 'saved' : r.code);
}

export async function setMaintenance(formData: FormData): Promise<void> {
  const module = String(formData.get('module') ?? '');
  const until = untilFromInput(String(formData.get('until') ?? ''));
  if (until === null) done('/maintenance', 'VALIDATION_FAILED');
  const text = (name: string) => String(formData.get(name) ?? '').trim();
  const body = {
    enabled: formData.get('enabled') === 'true',
    ...(until ? { until } : {}),
    ...(text('message_en') ? { message_en: text('message_en') } : {}),
    ...(text('message_sv') ? { message_sv: text('message_sv') } : {}),
  };
  const r = await callAdmin(putMaintenance, `/maintenance/${encodeURIComponent(module)}`, { method: 'PUT', body }, { params: Promise.resolve({ module }) });
  done('/maintenance', r.ok ? 'saved' : r.code);
}
