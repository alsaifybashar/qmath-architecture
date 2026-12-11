import { route } from '@qmath/server/next';
import { profileApi } from '../profile-api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request) => profileApi().getMe(request));
export const PATCH = route((request, ctx) => profileApi().patchMe(request, ctx));
export const DELETE = route((request, ctx) => profileApi().deleteMe(request, ctx));
