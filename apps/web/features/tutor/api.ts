import type { TutorComponents } from '@qmath/contracts/api';
import { CLIENT_IDLE_ABORT_MS, decodeStream, type MessageContext, type MessageRequest, type StreamFrame } from '@qmath/contracts/tutor-stream';
import type { Locale } from '../../i18n/config';

export type Quota = TutorComponents['schemas']['Quota'];
export type Conversation = TutorComponents['schemas']['Conversation'];
export type { MessageContext, StreamFrame };

export interface Problem {
  status: number;
  code?: string;
  message?: Record<Locale, string>;
  resetsAt?: string;
}

export type ApiResult<T> = { ok: true; body: T } | { ok: false; problem: Problem };

const BASE = '/api/tutor/v1';

async function problemOf(response: Response): Promise<Problem> {
  let body: unknown;
  try {
    body = JSON.parse(await response.text());
  } catch {
    body = undefined;
  }
  const p = (typeof body === 'object' && body !== null ? body : {}) as { code?: unknown; message?: unknown; extra?: { resetsAt?: unknown } };
  const message = p.message as Partial<Record<Locale, unknown>> | undefined;
  return {
    status: response.status,
    ...(typeof p.code === 'string' ? { code: p.code } : {}),
    ...(typeof message?.en === 'string' && typeof message.sv === 'string' ? { message: { en: message.en, sv: message.sv } } : {}),
    ...(typeof p.extra?.resetsAt === 'string' ? { resetsAt: p.extra.resetsAt } : {}),
  };
}

/** One same-origin JSON call. Never throws: a network failure is status 0. */
export async function call<T>(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(`${BASE}${path}`, {
      ...init,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(10_000),
      headers: { accept: 'application/json', ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
    });
    if (!response.ok) return { ok: false, problem: await problemOf(response) };
    return { ok: true, body: (await response.json()) as T };
  } catch {
    return { ok: false, problem: { status: 0 } };
  }
}

export const tutorApi = {
  quota: (fetchImpl?: typeof fetch) => call<Quota>('/quota', {}, fetchImpl),
  createConversation: (context: MessageContext, locale: Locale, fetchImpl?: typeof fetch) =>
    call<Conversation>(
      '/conversations',
      {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({ contextType: context.contextType, contextId: context.contextId, locale }),
      },
      fetchImpl,
    ),
};

/**
 * Asks one question and calls `onFrame` for every frame as it arrives (api.md §5). Uses fetch and a ReadableStream
 * because EventSource cannot POST, and aborts after 45 s without a frame. Never throws: a pre-stream refusal returns
 * its problem, and a dropped or malformed stream returns status 0. Resolves `ok` only after `done` or `error`.
 */
export async function ask(
  conversationId: string,
  request: MessageRequest,
  onFrame: (frame: StreamFrame) => void,
  { signal, fetchImpl = fetch, idleMs = CLIENT_IDLE_ABORT_MS }: { signal?: AbortSignal; fetchImpl?: typeof fetch; idleMs?: number } = {},
): Promise<{ ok: true } | { ok: false; problem: Problem }> {
  const idle = new AbortController();
  let timer = setTimeout(() => idle.abort(), idleMs);
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(), idleMs);
  };
  try {
    const response = await fetchImpl(`${BASE}/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST',
      credentials: 'same-origin',
      signal: signal ? AbortSignal.any([signal, idle.signal]) : idle.signal,
      headers: { accept: 'text/event-stream', 'content-type': 'application/json', 'accept-language': request.locale },
      body: JSON.stringify(request),
    });
    if (!response.ok || !response.body) return { ok: false, problem: await problemOf(response) };
    for await (const frame of decodeStream(response.body)) {
      touch();
      onFrame(frame);
    }
    return { ok: true };
  } catch {
    return { ok: false, problem: { status: 0 } };
  } finally {
    clearTimeout(timer);
  }
}

const CONTEXT_TYPES = ['lesson', 'exercise', 'examReview'] as const;
const ID = /^[\w-]{1,64}$/;

/** The tutor context from the page query, or undefined when it is missing or malformed. The client never sends lesson text. */
export function contextFrom(query: Record<string, string | string[] | undefined>): MessageContext | undefined {
  const one = (key: string) => (typeof query[key] === 'string' ? query[key] : undefined);
  const contextType = CONTEXT_TYPES.find((t) => t === one('contextType'));
  const contextId = one('contextId');
  if (!contextType || !contextId || !ID.test(contextId)) return undefined;
  const lessonVersion = Number(one('lessonVersion'));
  const sectionId = one('sectionId');
  const exerciseId = one('exerciseId');
  return {
    contextType,
    contextId,
    ...(Number.isInteger(lessonVersion) && lessonVersion > 0 ? { lessonVersion } : {}),
    ...(sectionId && ID.test(sectionId) ? { sectionId } : {}),
    ...(exerciseId && ID.test(exerciseId) ? { exerciseId } : {}),
  };
}

/** True when the student has no normal questions left today or this month. */
export function exhausted(quota: Quota): boolean {
  return quota.daily.used >= quota.daily.limit || quota.monthly.used >= quota.monthly.limit;
}
