import { route } from '@qmath/server/next';
import { profileApi } from '../../../profile-api';

export const dynamic = 'force-dynamic';

export const GET = route(async (request, _ctx, { params }: { params: Promise<{ erasureRequestId: string }> }) =>
  profileApi().getErasure(request, (await params).erasureRequestId),
);
