import { createModuleDb } from '@qmath/modules';
import { createComplimentaryRevokeHandler } from '@qmath/modules/billing/complimentary';
import { adminApi, route } from '../../../../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

let revoke: ReturnType<typeof createComplimentaryRevokeHandler> | undefined;

export const POST = route((request, context, args: { params: Promise<{ userId: string }> }) =>
  (revoke ??= createComplimentaryRevokeHandler(adminApi().withAdmin, createModuleDb('billing')))(request, context, args),
);
