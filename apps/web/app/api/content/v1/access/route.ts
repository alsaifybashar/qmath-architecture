import { contentApi, route } from '../../api';

export const dynamic = 'force-dynamic';

export const GET = route((request, ctx) => contentApi().getAccess(request, ctx, undefined));
