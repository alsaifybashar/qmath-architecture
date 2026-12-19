import { createRefundHandler } from '@qmath/modules/billing/admin';
import { adminApi, billingAdmin, route } from '../../../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

let refund: ReturnType<typeof createRefundHandler> | undefined;

export const POST = route((request, context, args: { params: Promise<{ userId: string }> }) =>
  (refund ??= createRefundHandler(adminApi().withAdmin, billingAdmin()))(request, context, args),
);
