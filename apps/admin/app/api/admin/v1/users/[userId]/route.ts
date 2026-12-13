import { adminApi, route } from '../../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export const GET = route((request, context, args: { params: Promise<{ userId: string }> }) => adminApi().getUser(request, context, args));

export const DELETE = route((request, context, args: { params: Promise<{ userId: string }> }) => adminApi().requestUserErasure(request, context, args));
