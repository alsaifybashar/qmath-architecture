import type { AdminComponents } from '@qmath/contracts/api';
import { GET as listFlags } from '../../../api/admin/v1/flags/route';
import { setFlag } from '../../../../features/ops/actions';
import { callAdmin, requireSection } from '../../../../features/ops/admin-call';
import { opsMessages, resultMessage } from '../../../../features/ops/messages';
import { PageHeader, ScrollTable } from '../../../../components/ui/ui';
import { Notice, Status } from '../../../../features/ops/views';
import '../../../../features/ops/ops.css';

type FlagList = AdminComponents['schemas']['FlagList'];

export default async function FlagsPage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const { title } = await requireSection('flags');
  const [{ result }, m, flags] = await Promise.all([searchParams, opsMessages(), callAdmin<FlagList, []>(listFlags, '/flags')]);
  return (
    <>
      <PageHeader title={title} />
      <Notice notice={resultMessage(m, result)} />
      {!flags.ok ? (
        <p role="alert" className="qo-error">{m.loadFailed}</p>
      ) : flags.body.items.length === 0 ? (
        <p className="qa-muted">{m.noFlags}</p>
      ) : (
        <ScrollTable label={title}>
        <table className="qo-table">
          <caption>{title}</caption>
          <thead>
            <tr><th scope="col">{m.flag}</th><th scope="col">{m.state}</th><th scope="col">{m.updated}</th><th scope="col"><span className="qo-sr">{m.save}</span></th></tr>
          </thead>
          <tbody>
            {flags.body.items.map((f) => (
              <tr key={f.flagKey}>
                <th scope="row"><code>{f.flagKey}</code></th>
                <td><Status level={f.enabled ? 'good' : 'unknown'} m={m} label={f.enabled ? m.on : m.off} /></td>
                <td>{f.updatedAt === undefined ? <span className="qa-muted">{m.notReported}</span> : <time dateTime={f.updatedAt}>{f.updatedAt}</time>}</td>
                <td>
                  <form action={setFlag}>
                    <input type="hidden" name="flagKey" value={f.flagKey} />
                    <input type="hidden" name="enabled" value={String(!f.enabled)} />
                    <button type="submit" aria-label={`${f.enabled ? m.turnOff : m.turnOn}: ${f.flagKey}`}>{f.enabled ? m.turnOff : m.turnOn}</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </ScrollTable>
      )}
    </>
  );
}
