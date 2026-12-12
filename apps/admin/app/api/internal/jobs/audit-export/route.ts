import { route } from '@qmath/server/next';
import { auditExport } from './job';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = route((request) => auditExport(request));
