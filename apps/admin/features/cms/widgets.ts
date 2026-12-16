/** The editor's widgets text as the route's `widgets[]`: a JSON array of at most 50 objects. Empty text is no widgets. */
export function parseWidgets(text: string): Record<string, unknown>[] | undefined {
  if (text.trim() === '') return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const ok = Array.isArray(value) && value.length <= 50 && value.every((w) => typeof w === 'object' && w !== null && !Array.isArray(w));
  return ok ? (value as Record<string, unknown>[]) : undefined;
}

/** What the `content-assets` bucket and the upload route both accept (content admin port, ADM-02g). */
export const ASSET_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;
export const ASSET_MAX_BYTES = 10 * 1024 * 1024;
