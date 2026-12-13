import { route } from '@qmath/server/next';
import { consume } from './consumer';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export const POST = route((request) => consume(request));
