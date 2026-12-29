import type { AdminComponents } from '@qmath/contracts/api';
import { hasAdminGroup } from '@qmath/authz';
import { GET as listMaintenance } from '../../../api/admin/v1/maintenance/route';
import { setMaintenance } from '../../../../features/ops/actions';
import { callAdmin, requireSection } from '../../../../features/ops/admin-call';
import { untilToInput } from '../../../../features/ops/format';
import { opsMessages, resultMessage } from '../../../../features/ops/messages';
import { PageHeader } from '../../../../components/ui/ui';
import { Notice, Status } from '../../../../features/ops/views';
import '../../../../features/ops/ops.css';

type MaintenanceList = AdminComponents['schemas']['MaintenanceList'];

/** admin-support reads; only admin-super writes (the PUT route checks again, with step-up). */
export default async function MaintenancePage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const { admin, title } = await requireSection('maintenance');
  const [{ result }, m, list] = await Promise.all([searchParams, opsMessages(), callAdmin<MaintenanceList, []>(listMaintenance, '/maintenance')]);
  const canWrite = hasAdminGroup({ adminId: admin.adminId, groups: [...admin.groups] }, ['admin-super']);
  return (
    <>
      <PageHeader title={title} />
      <Notice notice={resultMessage(m, result)} />
      {!canWrite && <p className="qa-muted">{m.readOnly}</p>}
      {!list.ok ? (
        <p role="alert" className="qo-error">{m.loadFailed}</p>
      ) : (
        list.body.items.map((s) => (
          <section key={s.module} className="qo-section" style={{ marginBlockEnd: '1rem' }} aria-labelledby={`mt-${s.module}`}>
            <h2 id={`mt-${s.module}`}>
              {s.module} <Status level={s.enabled ? 'warning' : 'good'} m={m} label={s.enabled ? m.on : m.off} />
            </h2>
            {canWrite && (
              <form action={setMaintenance} className="qo-form">
                <input type="hidden" name="module" value={s.module} />
                <label>
                  {m.state}
                  <select name="enabled" defaultValue={String(s.enabled)}>
                    <option value="false">{m.off}</option>
                    <option value="true">{m.on}</option>
                  </select>
                </label>
                <label>
                  {m.until}
                  <input type="datetime-local" name="until" defaultValue={untilToInput(s.until)} />
                </label>
                <label>
                  {m.messageEn}
                  <input name="message_en" maxLength={500} defaultValue={s.message_en ?? ''} />
                </label>
                <label lang="sv">
                  {m.messageSv}
                  <input name="message_sv" maxLength={500} defaultValue={s.message_sv ?? ''} />
                </label>
                <button type="submit" className="qa-primary">{m.save}</button>
              </form>
            )}
          </section>
        ))
      )}
    </>
  );
}
