import { route } from '@qmath/server/next';
import { profileApi } from '../../profile-api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request) => profileApi().getConsent(request));
export const PUT = route((request, ctx) => profileApi().putConsent(request, ctx));
