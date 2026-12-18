import { route } from '@qmath/server/next';
import { serveBundle } from '../bundles';

export const dynamic = 'force-dynamic';
export const maxDuration = 10;

export const GET = route((request) => serveBundle(request));
