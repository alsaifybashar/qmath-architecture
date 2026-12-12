import type { ConverseCommandInput } from '@aws-sdk/client-bedrock-runtime';

type DocumentType = NonNullable<ConverseCommandInput['additionalModelRequestFields']>;

export type Route = 'R1' | 'R2' | 'R3' | 'GRADE' | 'GRADE_ESCALATE' | 'CLASSIFY';

export interface ModelSpec {
  profileId: string;
  additionalModelRequestFields?: DocumentType;
}

// shortcut: README §5.4 and bedrock-account-setup.md name only the families (eu.anthropic.claude-haiku-5-5-*,
// eu.anthropic.claude-sonnet-5-5-*, eu.amazon.nova-micro-*); the Nova suffixes, Nova 2 Lite and the
// thinking/effort field shapes are unverified. Confirm with `aws bedrock list-inference-profiles --region eu-north-1`
// and a dev call before TUT-04, then move them to admin.flags.
const HAIKU = 'eu.anthropic.claude-haiku-5-5';
const SONNET = 'eu.anthropic.claude-sonnet-5-5';
const NOVA_MICRO = 'eu.amazon.nova-micro-v1:0';
const NOVA_2_LITE = 'eu.amazon.nova-2-lite-v1:0';

const effort = (level: 'medium' | 'high'): DocumentType => ({
  thinking: { type: 'adaptive' },
  output_config: { effort: level },
});

// ADR-0014: R1 Haiku thinking off, R2 Haiku adaptive medium, R3 Sonnet medium, grading Haiku high then Sonnet.
export const MODELS: Readonly<Record<Route, ModelSpec>> = {
  R1: { profileId: HAIKU, additionalModelRequestFields: { thinking: { type: 'disabled' } } },
  R2: { profileId: HAIKU, additionalModelRequestFields: effort('medium') },
  R3: { profileId: SONNET, additionalModelRequestFields: effort('medium') },
  GRADE: { profileId: HAIKU, additionalModelRequestFields: effort('high') },
  GRADE_ESCALATE: { profileId: SONNET, additionalModelRequestFields: effort('medium') },
  CLASSIFY: { profileId: NOVA_MICRO },
};

// ADR-0014 fallbacks: Nova 2 Lite for R1/R2, Haiku at effort high for R3. All stay in the EU.
const FALLBACKS: Partial<Record<Route, ModelSpec>> = {
  R1: { profileId: NOVA_2_LITE },
  R2: { profileId: NOVA_2_LITE },
  R3: MODELS.GRADE,
};

export interface RouteOptions {
  /** The primary model's breaker is open. */
  fallback?: boolean;
  /** Spend ladder (ADR-0035): the pool is at 85 %, so R3 moves to Haiku at effort high. */
  noDeep?: boolean;
  /** Spend ladder: the pool is full or the user passed the soft cap, so Haiku-R1 only. */
  haikuOnly?: boolean;
}

export function selectModel(route: Route, opts: RouteOptions = {}): ModelSpec {
  let r = route;
  if (opts.haikuOnly && (r === 'R2' || r === 'R3')) r = 'R1';
  const spec = opts.noDeep && r === 'R3' ? MODELS.GRADE : MODELS[r];
  const chosen = opts.fallback ? (FALLBACKS[r] ?? spec) : spec;
  assertEuProfile(chosen.profileId);
  return chosen;
}

export class NonEuProfileError extends Error {
  constructor(profileId: string) {
    super(`Bedrock profile is not an eu. inference profile: ${profileId}`);
    this.name = 'NonEuProfileError';
  }
}

export function assertEuProfile(profileId: string): void {
  if (!/^eu\.[a-z0-9-]+\.[a-z0-9.:-]+$/.test(profileId)) throw new NonEuProfileError(profileId);
}
