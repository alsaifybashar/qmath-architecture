import { route } from '@qmath/server/next';
import { profileApi } from '../profile-api';

export const dynamic = 'force-dynamic';

export const GET = route(() => profileApi().health());
