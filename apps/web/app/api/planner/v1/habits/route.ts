import { plannerApi, route } from '../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request, ctx) => plannerApi().getHabits(request, ctx, undefined));
