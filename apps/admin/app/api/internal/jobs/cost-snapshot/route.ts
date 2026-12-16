import { route } from '@qmath/server/next';
import { costSnapshot } from './job';

export const dynamic = 'force-dynamic';
// runCostSnapshot's worst case is under 25 s (3 x 5 s per source, backoff, one write).
export const maxDuration = 30;

export const GET = route((request) => costSnapshot(request));
