import { notificationsApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ notificationId: string }> };

export const POST = route(async (request, ctx, { params }: Params) => notificationsApi().markRead(request, ctx, await params));
