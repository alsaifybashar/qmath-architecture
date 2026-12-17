import { createModuleDb } from '@qmath/modules';
import { createComplimentaryHandler } from '@qmath/modules/billing/complimentary';
import { adminApi, route } from '../../../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

let grant: ReturnType<typeof createComplimentaryHandler> | undefined;

export const POST = route((request, context, args: { params: Promise<{ userId: string }> }) =>
  (grant ??= createComplimentaryHandler(adminApi().withAdmin, createModuleDb('billing')))(request, context, args),
);
