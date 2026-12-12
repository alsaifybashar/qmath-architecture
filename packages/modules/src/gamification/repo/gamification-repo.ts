import type { Sql } from '@qmath/events';
import type { CityRow, PlacementRow, ProgressRow } from '../domain/city.js';

export async function city(tx: Sql, userId: string, forUpdate = false): Promise<CityRow | undefined> {
  const { rows } = await tx.query<CityRow>(
    `select level, population, build_points, version::text as version from gamification.cities where user_id = $1${forUpdate ? ' for update' : ''}`,
    [userId],
  );
  return rows[0];
}

export async function placements(tx: Sql, userId: string): Promise<PlacementRow[]> {
  const { rows } = await tx.query<PlacementRow>(
    'select building_type, x, y, created_at from gamification.placements where user_id = $1 order by placement_id',
    [userId],
  );
  return rows;
}

export async function occupied(tx: Sql, userId: string, x: number, y: number): Promise<boolean> {
  const { rows } = await tx.query('select 1 from gamification.placements where user_id = $1 and x = $2 and y = $3', [userId, x, y]);
  return rows.length > 0;
}

/** Compare-and-set on `version`: false when an event handler changed the city since it was read. */
export async function spend(tx: Sql, userId: string, version: string, cost: number): Promise<CityRow | undefined> {
  const { rows } = await tx.query<CityRow>(
    `update gamification.cities set build_points = build_points - $3, version = version + 1
      where user_id = $1 and version = $2::bigint and build_points >= $3
      returning level, population, build_points, version::text as version`,
    [userId, version, cost],
  );
  return rows[0];
}

export async function insertPlacement(
  tx: Sql,
  p: { placementId: string; userId: string; tenantId: string; buildingType: string; x: number; y: number },
): Promise<void> {
  await tx.query(
    'insert into gamification.placements (placement_id, user_id, tenant_id, building_type, x, y) values ($1, $2, $3, $4, $5, $6)',
    [p.placementId, p.userId, p.tenantId, p.buildingType, p.x, p.y],
  );
}

export async function progress(tx: Sql, userId: string): Promise<ProgressRow[]> {
  const { rows } = await tx.query<ProgressRow>(
    'select achievement_id, progress, unlocked_at from gamification.achievements where user_id = $1',
    [userId],
  );
  return rows;
}

export async function pointsBySource(tx: Sql, userId: string): Promise<{ source: string; points: number }[]> {
  const { rows } = await tx.query<{ source: string; points: number }>(
    'select source, sum(points)::int as points from gamification.ledger where user_id = $1 group by source order by source',
    [userId],
  );
  return rows;
}

export async function healthProbe(tx: Sql): Promise<void> {
  await tx.query('select 1 from gamification.cities limit 1');
}
