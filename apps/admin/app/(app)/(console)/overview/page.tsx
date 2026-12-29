import type { AdminComponents } from '@qmath/contracts/api';
import { hasAdminGroup } from '@qmath/authz';
import Link from 'next/link';
import { GET as getCosts } from '../../../api/admin/v1/costs/route';
import { GET as getHealth } from '../../../api/admin/v1/health/route';
import { PageHeader, StatTile, StatusBadge } from '../../../../components/ui/ui';
import { callAdmin, requireSection } from '../../../../features/ops/admin-call';
import { needsAttention, sumReported, type Source } from '../../../../features/ops/attention';
import { formatPercent, formatUsd } from '../../../../features/ops/format';
import { opsMessages } from '../../../../features/ops/messages';
import { attentionText, overviewMessages } from '../../../../features/ops/overview-messages';
import { ModuleTable } from '../../../../features/ops/views';
import { requestMessages } from '../../../../components/console/messages';
import '../../../../features/ops/ops.css';

type AdminHealth = AdminComponents['schemas']['AdminHealth'];
type Costs = AdminComponents['schemas']['Costs'];

/** Home: only reads what the health and cost routes already return, and only those the admin's roles cover. */
export default async function OverviewPage() {
  const { admin, title } = await requireSection('overview');
  const roles = { adminId: admin.adminId, groups: [...admin.groups] };
  const [o, m, { m: c }] = await Promise.all([overviewMessages(), opsMessages(), requestMessages()]);
  const [healthRes, costsRes] = await Promise.all([
    hasAdminGroup(roles, ['admin-support']) ? callAdmin<AdminHealth, []>(getHealth, '/health') : undefined,
    hasAdminGroup(roles, ['admin-super']) ? callAdmin<Costs, []>(getCosts, '/costs') : undefined,
  ]);
  const health: Source<AdminHealth> = healthRes === undefined ? undefined : healthRes.ok ? healthRes.body : 'failed';
  const costs: Source<Costs> = costsRes === undefined ? undefined : costsRes.ok ? costsRes.body : 'failed';
  const items = needsAttention({ health, costs });
  const pct = (r: number) => formatPercent(r);
  const h = typeof health === 'object' ? health : undefined;
  const k = typeof costs === 'object' ? costs : undefined;
  const asked = health !== undefined || costs !== undefined;
  return (
    <>
      <PageHeader title={title} meta={o.lead} />
      <div className="qo-stack">
        <section className="qo-section" aria-labelledby="ov-attention">
          <h2 id="ov-attention">{o.attention}</h2>
          {items.length > 0 ? (
            <ul className="qo-list">
              {items.map((a, i) => (
                <li key={i}>
                  <StatusBadge tone={a.tone}>{a.tone === 'bad' ? o.bad : o.warn}</StatusBadge>
                  <span>{attentionText(o, a, pct)}</span>
                  <Link href={`/${a.section}`}>{o.open}: {c.sections[a.section]}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="qa-muted">{asked ? o.allClear : o.noAccess}</p>
          )}
        </section>
        {asked && (
          <section aria-labelledby="ov-figures" className="qo-stack">
            <h2 id="ov-figures">{o.figures}</h2>
            <div className="qa-tiles">
              {h !== undefined && (
                <>
                  <StatTile label={o.availability} value={h.availabilitySli === undefined ? o.notReported : formatPercent(h.availabilitySli, 2)} />
                  <StatTile label={o.errors} value={fmt(sumReported(h.modules.map((x) => x.errors5xx)), o.notReported)} note={o.errorsNote} />
                  <StatTile label={o.dlqTotal} value={fmt(sumReported(h.modules.map((x) => x.dlqDepth)), o.notReported)} />
                </>
              )}
              {k !== undefined && (
                <>
                  <StatTile label={o.monthSpend} value={formatUsd(k.byService.reduce((s, l) => s + l.amount, 0))} />
                  <StatTile label={o.aiSpend} value={formatUsd(k.aiSpend.spent)} note={o.aiSpendNote(formatUsd(k.aiSpend.cap))} />
                </>
              )}
            </div>
            <p className="qo-legend">{o.legend} {o.noChange}</p>
          </section>
        )}
        {h !== undefined && <ModuleTable rows={h.modules} m={m} caption={o.moduleCaption} notReported={o.notReported} />}
      </div>
    </>
  );
}

const fmt = (v: number | undefined, none: string): string => (v === undefined ? none : String(v));
