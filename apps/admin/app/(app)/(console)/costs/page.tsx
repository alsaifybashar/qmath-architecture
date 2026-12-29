import type { AdminComponents } from '@qmath/contracts/api';
import { GET as getCosts } from '../../../api/admin/v1/costs/route';
import { PageHeader, StatTile } from '../../../../components/ui/ui';
import { callAdmin, requireSection } from '../../../../features/ops/admin-call';
import { formatPercent, formatUsd, spendLevel } from '../../../../features/ops/format';
import { opsMessages } from '../../../../features/ops/messages';
import { BarList, Meter, Status } from '../../../../features/ops/views';
import '../../../../features/ops/ops.css';

type Costs = AdminComponents['schemas']['Costs'];

/** Month-to-date USD from the route's cached snapshot, plus AI spend against the tutor's hard cap. */
export default async function CostsPage() {
  const { title } = await requireSection('costs');
  const [m, costs] = await Promise.all([opsMessages(), callAdmin<Costs, []>(getCosts, '/costs')]);
  if (!costs.ok) return <><PageHeader title={title} /><p role="alert" className="qo-error">{m.loadFailed}</p></>;
  const { byService, byModule, byAccount, aiSpend, snapshotAt } = costs.body;
  const total = byService.reduce((sum, l) => sum + l.amount, 0);
  const level = spendLevel(aiSpend.spent, aiSpend.cap);
  const ratio = aiSpend.cap > 0 ? aiSpend.spent / aiSpend.cap : 0;
  return (
    <>
      <PageHeader title={title} {...(snapshotAt === undefined ? {} : { meta: `${m.snapshotAt} ${snapshotAt}` })} />
      <div className="qa-tiles">
        <StatTile label={m.totalMonth} value={formatUsd(total)} />
        <StatTile label={m.aiSpend} value={formatUsd(aiSpend.spent)} note={`${formatPercent(ratio)} ${m.of} ${formatUsd(aiSpend.cap)}`} />
      </div>
      <div className="qo-section" style={{ marginBlock: '1rem' }}>
        <Meter label={m.aiSpend} ratio={ratio}>
          <Status level={level} m={m} />
        </Meter>
      </div>
      {byService.length + byModule.length + byAccount.length === 0 ? (
        <p className="qa-muted">{m.noCosts}</p>
      ) : (
        <>
          <BarList title={m.byService} lines={byService} m={m} />
          <BarList title={m.byModule} lines={byModule} m={m} />
          <BarList title={m.byAccount} lines={byAccount} m={m} />
        </>
      )}
    </>
  );
}
