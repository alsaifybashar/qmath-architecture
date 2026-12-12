import { plannerApi, route } from '../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request, ctx) => plannerApi().listItems(request, ctx, undefined));
export const POST = route((request, ctx) => plannerApi().createItem(request, ctx, undefined));
