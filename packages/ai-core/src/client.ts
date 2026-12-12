import {
  BedrockRuntimeClient,
  ConverseCommand,
  ConverseStreamCommand,
  type ConverseCommandOutput,
  type ConverseStreamCommandOutput,
  type Message,
  type StopReason,
  type SystemContentBlock,
  type TokenUsage,
} from '@aws-sdk/client-bedrock-runtime';
import { awsCredentialsProvider } from '@vercel/functions/oidc';
import { CircuitBreaker, type BreakerOptions } from './breaker.js';
import { assertEuProfile, type ModelSpec } from './models.js';

export type Send = (command: ConverseCommand | ConverseStreamCommand, options: { abortSignal: AbortSignal }) => Promise<unknown>;

export interface AskInput {
  model: ModelSpec;
  messages: Message[];
  system?: SystemContentBlock[];
  /** Always explicit: an unset cap reserves the model maximum against the Bedrock quota. */
  maxTokens: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface AskResult {
  profileId: string;
  text: string;
  stopReason: StopReason | undefined;
  usage: TokenUsage | undefined;
}

export type StreamEvent = { type: 'text'; text: string } | ({ type: 'done' } & Omit<AskResult, 'text'>);

// ADR-0032: each timeout covers all SDK attempts. tutor-stream runs 120 s > 60 s generation + 1 s;
// a synchronous caller of converse() needs a budget above 20 s + 1 s.
export const STREAM_TIMEOUT_MS = 60_000;
export const CONVERSE_TIMEOUT_MS = 20_000;

// Caller mistakes, not Bedrock health; everything else (throttling, timeouts, 5xx) counts against the breaker.
const CLIENT_FAULTS = new Set(['ValidationException', 'AccessDeniedException', 'ResourceNotFoundException', 'NonEuProfileError']);

export interface BedrockOptions {
  send?: Send;
  env?: NodeJS.ProcessEnv;
  breaker?: Omit<BreakerOptions, 'onChange'>;
  /** Hook for ai.circuit.changed. */
  onBreakerChange?: (profileId: string, state: string, reason: string) => void;
}

export function createBedrock(opts: BedrockOptions = {}) {
  let send = opts.send;
  const breakers = new Map<string, CircuitBreaker>();

  const breaker = (profileId: string): CircuitBreaker => {
    let b = breakers.get(profileId);
    if (!b) {
      const onChange = opts.onBreakerChange;
      b = new CircuitBreaker({
        ...opts.breaker,
        ...(onChange && { onChange: (state, reason) => onChange(profileId, state, reason) }),
      });
      breakers.set(profileId, b);
    }
    return b;
  };

  const prepare = (input: AskInput, defaultTimeout: number) => {
    const { profileId, additionalModelRequestFields } = input.model;
    assertEuProfile(profileId);
    send ??= defaultSend(opts.env ?? process.env);
    const b = breaker(profileId);
    b.acquire();
    const timeout = AbortSignal.timeout(input.timeoutMs ?? defaultTimeout);
    const abortSignal = input.signal ? AbortSignal.any([timeout, input.signal]) : timeout;
    const command = {
      modelId: profileId,
      messages: input.messages,
      inferenceConfig: { maxTokens: input.maxTokens },
      ...(input.system && { system: input.system }),
      ...(additionalModelRequestFields && { additionalModelRequestFields }),
    };
    const settle = (err: unknown) => {
      const name = (err as Error | undefined)?.name ?? 'Error';
      if (input.signal?.aborted || CLIENT_FAULTS.has(name)) b.release();
      else b.failure(name);
    };
    return { b, send, command, abortSignal, settle };
  };

  return {
    breaker,

    async converse(input: AskInput): Promise<AskResult> {
      const { b, send, command, abortSignal, settle } = prepare(input, CONVERSE_TIMEOUT_MS);
      try {
        const out = (await send(new ConverseCommand(command), { abortSignal })) as ConverseCommandOutput;
        b.success();
        const text = (out.output?.message?.content ?? []).map((c) => c.text ?? '').join('');
        return { profileId: command.modelId, text, stopReason: out.stopReason, usage: out.usage };
      } catch (err) {
        settle(err);
        throw err;
      }
    },

    async *stream(input: AskInput): AsyncGenerator<StreamEvent> {
      const { b, send, command, abortSignal, settle } = prepare(input, STREAM_TIMEOUT_MS);
      let settled = false;
      try {
        const out = (await send(new ConverseStreamCommand(command), { abortSignal })) as ConverseStreamCommandOutput;
        let stopReason: StopReason | undefined;
        let usage: TokenUsage | undefined;
        for await (const ev of out.stream ?? []) {
          const fault = ev.throttlingException ?? ev.serviceUnavailableException ?? ev.internalServerException ?? ev.modelStreamErrorException ?? ev.validationException;
          if (fault) throw fault;
          if (ev.contentBlockDelta?.delta?.text) yield { type: 'text', text: ev.contentBlockDelta.delta.text };
          if (ev.messageStop) stopReason = ev.messageStop.stopReason;
          if (ev.metadata?.usage) usage = ev.metadata.usage;
        }
        settled = true;
        b.success();
        yield { type: 'done', profileId: command.modelId, stopReason, usage };
      } catch (err) {
        settled = true;
        settle(err);
        throw err;
      } finally {
        if (!settled) b.release();
      }
    },
  };
}

function defaultSend(env: NodeJS.ProcessEnv): Send {
  const region = env.AWS_REGION;
  const roleArn = env.AWS_ROLE_ARN;
  if (!region || !roleArn) throw new Error('AWS_REGION and AWS_ROLE_ARN must be set');
  const client = new BedrockRuntimeClient({ region, credentials: awsCredentialsProvider({ roleArn }), maxAttempts: 2 });
  return (command, options) => client.send(command as ConverseCommand, options);
}
