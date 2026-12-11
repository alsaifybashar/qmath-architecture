import { contentApi, route } from '../../api';

export const dynamic = 'force-dynamic';

export const GET = route((request, ctx) => contentApi().listProgress(request, ctx, undefined));
