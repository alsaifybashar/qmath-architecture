import { adminApi, route } from '../../../_lib/wiring';

export const dynamic = 'force-dynamic';

export const GET = route((request, context, args: { params: Promise<{ jobId: string }> }) =>
  adminApi().job(request, context, args),
);
