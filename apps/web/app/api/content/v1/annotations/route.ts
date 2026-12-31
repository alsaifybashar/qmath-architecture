import { contentApi, route } from '../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request, ctx) => contentApi().listAnnotations(request, ctx, undefined));
