import type { AdminComponents } from '@qmath/contracts/api';
import { GET as getHealth } from '../../../api/admin/v1/health/route';
import { callAdmin, requireSection } from '../../../../features/ops/admin-call';
import { alarmLevel, breakerLevel, formatPercent } from '../../../../features/ops/format';
import { opsMessages } from '../../../../features/ops/messages';
import { Status } from '../../../../features/ops/views';
import '../../../../features/ops/ops.css';

type AdminHealth = AdminComponents['schemas']['AdminHealth'];

/** The route serves a 5-minute cached snapshot; this page shows it as is, with its time. */
export default async function HealthPage() {
  const { title } = await requireSection('health');
  const [m, health] = await Promise.all([opsMessages(), callAdmin<AdminHealth, []>(getHealth, '/health')]);
  if (!health.ok) return <><h1>{title}</h1><p role="alert" className="qo-error">{m.loadFailed}</p></>;
  const { modules, availabilitySli, generatedAt } = health.body;
  const num = (v: number | undefined, unit = '') => (v === undefined ? <span className="qa-muted">{m.notReported}</span> : `${v}${unit}`);
  return (
    <>
      <h1>{title}</h1>
      <div className="qo-tiles">
        <div className="qo-tile">
          <div>{m.availability}</div>
          <div className="qo-value">{availabilitySli === undefined ? <span className="qa-muted">{m.notReported}</span> : formatPercent(availabilitySli, 2)}</div>
        </div>
      </div>
      <table className="qo-table">
        <caption className="qa-muted" style={{ captionSide: 'bottom', textAlign: 'start' }}>
          {m.generatedAt} <time dateTime={generatedAt}>{generatedAt}</time>
        </caption>
        <thead>
          <tr>
            <th scope="col">{m.module}</th>
            <th scope="col">{m.alarm}</th>
            <th scope="col">{m.p95}</th>
            <th scope="col">{m.errors5xx}</th>
            <th scope="col">{m.dlq}</th>
            <th scope="col">{m.breaker}</th>
          </tr>
        </thead>
        <tbody>
          {modules.map((h) => (
            <tr key={h.module}>
              <th scope="row">{h.module}</th>
              <td><Status level={alarmLevel(h.alarmState)} m={m} label={h.alarmState} /></td>
              <td className="qo-num">{num(h.p95Ms === undefined ? undefined : Math.round(h.p95Ms), ' ms')}</td>
              <td className="qo-num">{num(h.errors5xx)}</td>
              <td className="qo-num">{num(h.dlqDepth)}</td>
              <td>{h.breakerState === undefined ? <span className="qa-muted">{m.notReported}</span> : <Status level={breakerLevel(h.breakerState)} m={m} label={h.breakerState} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
