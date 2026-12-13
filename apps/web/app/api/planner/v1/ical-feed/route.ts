import { plannerApi, route } from '../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request, ctx) => plannerApi().getIcalFeed(request, ctx, undefined));
export const POST = route((request, ctx) => plannerApi().createIcalFeed(request, ctx, undefined));
export const DELETE = route((request, ctx) => plannerApi().revokeIcalFeed(request, ctx, undefined));
