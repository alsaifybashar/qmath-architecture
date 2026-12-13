import { createModuleDb } from '@qmath/modules';
import { createTutorAdmin } from '@qmath/modules/tutor/admin';
import { parseJsonBody, readBody } from '@qmath/server';
import { adminApi, route } from '../../../_lib/wiring';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

let port: ReturnType<typeof createTutorAdmin> | undefined;
/** The tutor module's admin port on its own role (TUTOR_DATABASE_URL); built on first use so `next build` needs no secrets. */
const tutor = () => (port ??= createTutorAdmin({ db: createModuleDb('tutor') }));

const target = () => ({ type: 'ai-limits', id: 'global' });

/** `GET /v1/ai/spend-cap`: admin:admin-super (api.md §4.11). */
export const GET = route((request, context) =>
  adminApi().withAdmin({ groups: ['admin-super'], action: 'ai.spend-cap.view', target }, async (ctx) => ({
    status: 200,
    body: await tutor().getSpendCap(ctx.admin),
    headers: { 'cache-control': 'no-store' },
  }))(request, context),
);

/** `PUT /v1/ai/spend-cap`: admin:admin-super+stepup, the RB-06 override. Writes a new limits version, emits ai.cap.changed. */
export const PUT = route((request, context) =>
  adminApi().withAdmin({ groups: ['admin-super'], stepUp: true, action: 'ai.spend-cap.set', target }, async (ctx) => {
    const raw = await readBody(request);
    return ctx.idempotent(
      raw,
      async () => {
        const limits = await tutor().putSpendCap(ctx.admin, parseJsonBody(raw), { correlationId: ctx.correlationId });
        // Config only, no personal data (README §11.2).
        ctx.audit.diff = { globalCap: limits.globalCap, pools: limits.pools };
        return { status: 200, body: limits, headers: { 'cache-control': 'no-store' } };
      },
      { required: false },
    );
  })(request, context),
);
