import type { Sql } from '@qmath/events';
import type { Counter, Pool, PoolTier } from '../domain/quota.js';
import type { ConversationCreate } from '../domain/schemas.js';

export interface ConversationRow {
  conversation_id: string;
  context_type: string;
  context_id: string;
  locale: string;
  created_at: Date | string;
  updated_at: Date | string;
}

const CONVERSATION = 'conversation_id, context_type, context_id, locale, created_at, updated_at';

export async function examLocked(tx: Sql, userId: string): Promise<boolean> {
  const { rows } = await tx.query('select 1 from tutor.exam_locks where user_id = $1 and locked_until > now()', [userId]);
  return rows.length > 0;
}

export async function insertConversation(
  tx: Sql,
  input: ConversationCreate & { conversationId: string; userId: string; tenantId: string },
): Promise<ConversationRow> {
  const { rows } = await tx.query<ConversationRow>(
    `insert into tutor.conversations (conversation_id, user_id, tenant_id, context_type, context_id, lesson_id, locale)
     values ($1, $2, $3, $4, $5, case when $4 = 'lesson' then $5 end, $6) returning ${CONVERSATION}`,
    [input.conversationId, input.userId, input.tenantId, input.contextType, input.contextId, input.locale],
  );
  const row = rows[0];
  if (!row) throw new Error('conversation insert returned no row');
  return row;
}

/** Newest first: conversation IDs are ULIDs, so they sort by creation time and serve as the keyset. */
export async function listConversations(
  tx: Sql,
  userId: string,
  contextId: string | undefined,
  before: string | undefined,
  limit: number,
): Promise<ConversationRow[]> {
  const { rows } = await tx.query<ConversationRow>(
    `select ${CONVERSATION} from tutor.conversations
      where user_id = $1 and ($2::text is null or context_id = $2) and ($3::text is null or conversation_id < $3)
      order by conversation_id desc limit $4`,
    [userId, contextId ?? null, before ?? null, limit],
  );
  return rows;
}

export async function conversation(tx: Sql, userId: string, conversationId: string): Promise<ConversationRow | undefined> {
  const { rows } = await tx.query<ConversationRow>(
    `select ${CONVERSATION} from tutor.conversations where user_id = $1 and conversation_id = $2`,
    [userId, conversationId],
  );
  return rows[0];
}

export async function messages(
  tx: Sql,
  userId: string,
  conversationId: string,
): Promise<{ message_id: string; role: 'student' | 'tutor'; text_scrubbed: string; created_at: Date | string }[]> {
  const { rows } = await tx.query<{ message_id: string; role: 'student' | 'tutor'; text_scrubbed: string; created_at: Date | string }>(
    `select message_id, role, text_scrubbed, created_at from tutor.messages
      where user_id = $1 and conversation_id = $2 and expires_at > now() order by created_at, message_id`,
    [userId, conversationId],
  );
  return rows;
}

export async function deleteConversation(tx: Sql, userId: string, conversationId: string): Promise<boolean> {
  const { rows } = await tx.query(
    'delete from tutor.conversations where user_id = $1 and conversation_id = $2 returning 1',
    [userId, conversationId],
  );
  return rows.length > 0;
}

/** The answer being rated and the context it was asked in. */
export async function answerContext(tx: Sql, userId: string, messageId: string): Promise<string | undefined> {
  const { rows } = await tx.query<{ context_id: string }>(
    `select c.context_id from tutor.messages m join tutor.conversations c using (conversation_id, user_id)
      where m.user_id = $1 and m.message_id = $2 and m.role = 'tutor' and m.expires_at > now()`,
    [userId, messageId],
  );
  return rows[0]?.context_id;
}

export async function counters(tx: Sql, userId: string, day: string, month: string): Promise<{ day: Counter | undefined; month: Counter | undefined }> {
  const { rows } = await tx.query<Counter & { period: 'day' | 'month' }>(
    `select period, questions, deep, graded, spend_micros from tutor.usage_counters
      where user_id = $1 and ((period = 'day' and period_start = $2) or (period = 'month' and period_start = $3))`,
    [userId, day, month],
  );
  return { day: rows.find((r) => r.period === 'day'), month: rows.find((r) => r.period === 'month') };
}

/** System actor: the tier copy and the pools are not student-readable. */
export async function tierAndPools(tx: Sql, userId: string, month: string): Promise<{ tier: PoolTier; pools: Pool[] }> {
  const tiers = await tx.query<{ tier: PoolTier }>('select tier from tutor.tier_projection where user_id = $1', [userId]);
  const pools = await tx.query<Pool>(
    'select tier, cap_micros, reserved_micros, spent_micros from tutor.spend_pools where month = $1',
    [month],
  );
  return { tier: tiers.rows[0]?.tier ?? 'free', pools: pools.rows };
}

export async function healthProbe(tx: Sql): Promise<void> {
  await tx.query('select 1 from tutor.conversations limit 1');
}
