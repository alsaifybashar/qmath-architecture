import type { BadgeTone } from '../../components/ui/ui';

/** Which tone an account state gets. Suspended and erasure pending need a look; deleted is over. */
export const accountTone = (status: string): BadgeTone =>
  status === 'active' ? 'good' : status === 'suspended' ? 'bad' : status === 'erasure_pending' ? 'warn' : 'neutral';

/** An enum value as its word; an unknown value shows as it is. */
export const word = (table: Record<string, string>, key: string): string => (Object.hasOwn(table, key) ? (table[key] as string) : key);
