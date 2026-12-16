import { route } from '@qmath/server/next';
import { consume } from './consumer';

export const dynamic = 'force-dynamic';
// tutor_events (about 20 s), then AI grading: 90 s of new requests plus one request's 150 s model budget.
export const maxDuration = 300;

export const POST = route((request) => consume(request));
