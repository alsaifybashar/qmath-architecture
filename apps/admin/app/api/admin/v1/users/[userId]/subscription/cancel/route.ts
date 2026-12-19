import { createSubscriptionCancelHandler } from '@qmath/modules/billing/admin';
import { adminApi, billingAdmin, route } from '../../../../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

let cancel: ReturnType<typeof createSubscriptionCancelHandler> | undefined;

export const POST = route((request, context, args: { params: Promise<{ userId: string }> }) =>
  (cancel ??= createSubscriptionCancelHandler(adminApi().withAdmin, billingAdmin()))(request, context, args),
);
