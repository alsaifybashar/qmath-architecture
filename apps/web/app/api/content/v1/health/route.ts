import { contentApi, route } from '../../api';

export const dynamic = 'force-dynamic';

export const GET = route((request, ctx) => contentApi().getHealth(request, ctx, undefined));
