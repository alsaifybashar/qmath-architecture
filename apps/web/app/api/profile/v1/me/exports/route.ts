import { route } from '@qmath/server/next';
import { profileApi } from '../../profile-api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request) => profileApi().listExports(request));
export const POST = route((request, ctx) => profileApi().requestExport(request, ctx));
