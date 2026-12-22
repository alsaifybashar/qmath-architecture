import type { CmsMessages } from './messages';

// Apart from messages.ts, which reads the request headers, so the client editors can use them too.

export const errorText = (m: CmsMessages, code: string): string => (Object.hasOwn(m.errors, code) ? (m.errors[code] as string) : m.failed);

/** The form's word for a refused contract path such as `options.3` or `solution.sv`; an unknown path stays as it is. */
export function fieldName(m: CmsMessages, path: string): string {
  const [first = '', second = ''] = path.split(/[.[]/);
  const key = [`${first}.${second}`, first].find((k) => Object.hasOwn(m.fieldNames, k));
  return key === undefined ? path : (m.fieldNames[key] as string);
}
