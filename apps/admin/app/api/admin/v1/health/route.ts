import { adminApi, route } from '../../_lib/wiring';

export const dynamic = 'force-dynamic';

export const GET = route((request, context) => adminApi().health(request, context));
