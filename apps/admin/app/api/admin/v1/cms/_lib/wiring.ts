import { createModuleDb } from '@qmath/modules';
import { createCmsHandlers, createContentAdmin } from '@qmath/modules/content/admin';
// Relative path until `@qmath/modules` exports `./admin`, as in ../../../_lib/wiring.
import { isOnlyActiveAdmin } from '../../../../../../../../packages/modules/dist/admin/index.js';
import { adminApi } from '../../../_lib/wiring';

export { route } from '../../../_lib/wiring';

let api: ReturnType<typeof createCmsHandlers> | undefined;

/** The CMS routes on the admin app's `withAdmin`, calling content's admin port with content's own role. Built on first use. */
export function cmsApi() {
  api ??= (() => {
    const adminDb = createModuleDb('admin');
    return createCmsHandlers(adminApi().withAdmin, createContentAdmin(createModuleDb('content'), (adminId) => isOnlyActiveAdmin(adminDb, adminId)));
  })();
  return api;
}
