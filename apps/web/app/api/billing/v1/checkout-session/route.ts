import { billingApi, route } from '../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const POST = route((request, ctx) => billingApi().createCheckoutSession(request, ctx, undefined));
