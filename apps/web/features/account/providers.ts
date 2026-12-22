import type { Provider } from './messages';

const PROVIDERS: readonly Provider[] = ['google', 'azure', 'apple'];

/** Social sign-in on offer: the names listed in `AUTH_PROVIDERS` (comma-separated); unset means none. */
export function enabledProviders(): Provider[] {
  const listed = (process.env['AUTH_PROVIDERS'] ?? '').split(',').map((name) => name.trim());
  return PROVIDERS.filter((p) => listed.includes(p));
}
