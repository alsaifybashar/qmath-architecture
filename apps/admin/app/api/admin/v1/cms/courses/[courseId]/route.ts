import type { CmsRouteArgs } from '@qmath/modules/content/admin';
import { cmsApi, route } from '../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export const GET = route((request, context, args: CmsRouteArgs) => cmsApi().getCmsCourse(request, context, args));

export const PUT = route((request, context, args: CmsRouteArgs) => cmsApi().putCmsCourse(request, context, args));
