import type { DoneFrame, ErrorFrame, MessageRequest, MetaFrame, StreamFrame } from './schemas.js';

export const sampleRequest: MessageRequest = {
  question: 'Varför är derivatan av x^2 lika med 2x?',
  context: { contextType: 'lesson', contextId: 'les_01J0000000000000000000000A', lessonVersion: 12, sectionId: 'sec-3', exerciseId: null },
  locale: 'sv',
  mode: 'normal',
};

export const sampleMeta: MetaFrame = {
  event: 'meta',
  data: {
    messageId: 'msg_01J0000000000000000000000B',
    route: 'R2',
    model: 'haiku-5.5',
    promptVersion: 'tutor-r2@14',
    degraded: false,
    degradedReason: null,
  },
};

export const sampleDone: DoneFrame = {
  event: 'done',
  data: {
    messageId: 'msg_01J0000000000000000000000B',
    finishReason: 'end_turn',
    usage: { inputTokens: 5100, outputTokens: 420, cacheReadTokens: 4200 },
    quotaRemaining: { daily: 7, monthly: 88, deepDaily: 1 },
  },
};

export const sampleError: ErrorFrame = {
  event: 'error',
  data: {
    code: 'MODEL_TIMEOUT',
    retryable: true,
    message: { en: 'The tutor took too long to answer. Please try again.', sv: 'Handledaren svarade inte i tid. Försök igen.' },
  },
};

/** The happy-path example stream from api.md §5, including a keep-alive ping. */
export const happyPathFrames: StreamFrame[] = [
  sampleMeta,
  { event: 'delta', data: { text: 'Derivatan definieras som gränsvärdet $\\lim_{h\\to0}\\frac{(x+h)^2-x^2}{h}$' } },
  { event: 'ping' },
  { event: 'delta', data: { text: ' = 2x.' } },
  sampleDone,
];

/** Quota exhausted for the month on the last answer: `done` still carries zeroed `quotaRemaining`. */
export const quotaExhaustedFrames: StreamFrame[] = [
  { event: 'meta', data: { ...sampleMeta.data, degraded: true, degradedReason: 'userSoftCap' } },
  { event: 'delta', data: { text: 'Kort svar.' } },
  { event: 'done', data: { ...sampleDone.data, finishReason: 'max_tokens', usage: { inputTokens: 900, outputTokens: 64 }, quotaRemaining: { daily: 0, monthly: 0, deepDaily: 0 } } },
];

export const midStreamErrorFrames: StreamFrame[] = [sampleMeta, { event: 'delta', data: { text: 'Derivatan ' } }, sampleError];
