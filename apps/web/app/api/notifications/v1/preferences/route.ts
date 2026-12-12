import { notificationsApi, route } from '../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request, ctx) => notificationsApi().getPreferences(request, ctx, undefined));
export const PUT = route((request, ctx) => notificationsApi().putPreferences(request, ctx, undefined));
