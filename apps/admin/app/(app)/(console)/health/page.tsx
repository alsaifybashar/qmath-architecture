import type { AdminComponents } from '@qmath/contracts/api';
import { GET as getHealth } from '../../../api/admin/v1/health/route';
import { PageHeader, StatTile } from '../../../../components/ui/ui';
import { callAdmin, requireSection } from '../../../../features/ops/admin-call';
import { formatPercent } from '../../../../features/ops/format';
import { opsMessages } from '../../../../features/ops/messages';
import { ModuleTable } from '../../../../features/ops/views';
import '../../../../features/ops/ops.css';

type AdminHealth = AdminComponents['schemas']['AdminHealth'];

/** The route serves a 5-minute cached snapshot; this page shows it as is, with its time. */
export default async function HealthPage() {
  const { title } = await requireSection('health');
  const [m, health] = await Promise.all([opsMessages(), callAdmin<AdminHealth, []>(getHealth, '/health')]);
  if (!health.ok) return <><PageHeader title={title} /><p role="alert" className="qo-error">{m.loadFailed}</p></>;
  const { modules, availabilitySli, generatedAt } = health.body;
  return (
    <>
      <PageHeader title={title} meta={`${m.generatedAt} ${generatedAt}`} />
      <div className="qa-tiles">
        <StatTile label={m.availability} value={availabilitySli === undefined ? m.notReported : formatPercent(availabilitySli, 2)} />
      </div>
      <ModuleTable rows={modules} m={m} caption={title} notReported={m.notReported} />
    </>
  );
}
