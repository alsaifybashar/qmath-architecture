import type { AdminComponents } from '@qmath/contracts/api';
import { GET as getCosts } from '../../../api/admin/v1/costs/route';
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
  if (!costs.ok) return <><h1>{title}</h1><p role="alert" className="qo-error">{m.loadFailed}</p></>;
  const { byService, byModule, byAccount, aiSpend, snapshotAt } = costs.body;
  const total = byService.reduce((sum, l) => sum + l.amount, 0);
  const level = spendLevel(aiSpend.spent, aiSpend.cap);
  const ratio = aiSpend.cap > 0 ? aiSpend.spent / aiSpend.cap : 0;
  return (
    <>
      <h1>{title}</h1>
      <div className="qo-tiles">
        <div className="qo-tile">
          <div>{m.totalMonth}</div>
          <div className="qo-value">{formatUsd(total)}</div>
        </div>
        <div className="qo-tile">
          <div>{m.aiSpend}</div>
          <div className="qo-value">{formatUsd(aiSpend.spent)}</div>
          <Meter label={m.aiSpend} ratio={ratio}>
            <span>
              {formatPercent(ratio)} {m.of} {formatUsd(aiSpend.cap)} <Status level={level} m={m} />
            </span>
          </Meter>
        </div>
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
      {snapshotAt !== undefined && (
        <p className="qa-muted">
          {m.snapshotAt} <time dateTime={snapshotAt}>{snapshotAt}</time>
        </p>
      )}
    </>
  );
}
