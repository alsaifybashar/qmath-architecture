import { adminApi, route } from '../../../../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export const POST = route((request, context, args: { params: Promise<{ requestId: string }> }) => adminApi().approveGdprRequest(request, context, args));
