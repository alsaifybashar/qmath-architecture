/** One JSON line on stderr. Callers pass ids and codes only: no tokens, no personal data (README §13). */
export function logJson(fields: Record<string, string | number | boolean | undefined>): void {
  process.stderr.write(`${JSON.stringify(fields)}\n`);
}

export function errorFields(error: unknown): { errorName: string } {
  return { errorName: error instanceof Error ? error.name : typeof error };
}
