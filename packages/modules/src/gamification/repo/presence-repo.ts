import type { Sql } from '@qmath/events';

export async function sharesCampus(tx: Sql, userId: string): Promise<boolean> {
  return (await tx.query('select 1 from gamification.campus_sharing where user_id = $1 and withdrawn_at is null for share', [userId])).rows.length > 0;
}

export const report = (tx: Sql, p: { userId: string; tenantId: string; courseId: string; campus: string | undefined; at: string }) =>
  tx.query(
    `insert into gamification.presence (user_id, tenant_id, course_id, campus, seen_at) values ($1, $2, $3, $4, $5)
     on conflict (user_id) do update set course_id = excluded.course_id, campus = excluded.campus, seen_at = excluded.seen_at`,
    [p.userId, p.tenantId, p.courseId, p.campus ?? null, p.at],
  );

/** The others on the course since `since`, by university. */
export async function others(tx: Sql, userId: string, courseId: string, since: string): Promise<{ campus: string | null; students: number }[]> {
  return (
    await tx.query<{ campus: string | null; students: number }>(
      `select campus, count(*)::int as students from gamification.presence
        where course_id = $2 and seen_at > $3 and user_id <> $1 group by campus`,
      [userId, courseId, since],
    )
  ).rows;
}

export const grant = (tx: Sql, userId: string, tenantId: string, policyVersion: string, at: string) =>
  tx.query(
    `insert into gamification.campus_sharing as s (user_id, tenant_id, policy_version, granted_at) values ($1, $2, $3, $4)
     on conflict (user_id) do update set policy_version = excluded.policy_version, granted_at = excluded.granted_at, withdrawn_at = null
      where s.withdrawn_at is not null or s.policy_version <> excluded.policy_version`,
    [userId, tenantId, policyVersion, at],
  );

/** Also forgets the university that is stored now. */
export async function withdraw(tx: Sql, userId: string, at: string): Promise<void> {
  await tx.query('update gamification.campus_sharing set withdrawn_at = greatest($2::timestamptz, granted_at) where user_id = $1 and withdrawn_at is null', [userId, at]);
  await tx.query('update gamification.presence set campus = null where user_id = $1', [userId]);
}
