import type { CmsRouteArgs } from '@qmath/modules/content/admin';
import { cmsApi, route } from '../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export const GET = route((request, context) => cmsApi().listQuestionBank(request, context));

export const POST = route((request, context, args: CmsRouteArgs) => cmsApi().createQuestion(request, context, args));
