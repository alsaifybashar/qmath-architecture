import { adminApi, route } from '../../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export const PUT = route((request, context, args: { params: Promise<{ module: string }> }) =>
  adminApi().putMaintenance(request, context, args),
);
