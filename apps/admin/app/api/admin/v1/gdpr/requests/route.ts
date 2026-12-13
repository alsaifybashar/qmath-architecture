import { adminApi, route } from '../../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export const GET = route((request, context) => adminApi().listGdprRequests(request, context));
