import { createModuleDb } from '@qmath/modules';
import { createCmsHandlers, createContentAdmin } from '@qmath/modules/content/admin';
import { adminApi } from '../../../_lib/wiring';

export { route } from '../../../_lib/wiring';

let api: ReturnType<typeof createCmsHandlers> | undefined;

/** The CMS routes on the admin app's `withAdmin`, calling content's admin port with content's own role. Built on first use. */
export function cmsApi() {
  api ??= createCmsHandlers(adminApi().withAdmin, createContentAdmin(createModuleDb('content')));
  return api;
}
