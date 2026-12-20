import type { AdminComponents } from '@qmath/contracts/api';

type Template = AdminComponents['schemas']['CmsExamTemplate'];

/** The longest exam the form offers: 4 hours, the maintainer's limit; the route refuses more with 400. */
export const TEMPLATE_MAX_MINUTES = 240;
export const QUESTION_TYPES = ['mc', 'tf', 'numeric', 'symbolic', 'aiGraded'] as const;

/** The exam template form's fields as typed: minutes for `durationSec`, a percentage for `passRatio`. */
export interface TemplateDraft {
  titleEn: string;
  titleSv: string;
  minutes: string;
  questionCount: string;
  passPercent: string;
  topicIds: string;
  types: string[];
  premium: boolean;
}

export const BLANK_TEMPLATE: TemplateDraft = { titleEn: '', titleSv: '', minutes: '60', questionCount: '10', passPercent: '50', topicIds: '', types: [], premium: false };

/** A ratio as a percentage without float noise: 0.7 → 70, 2/3 → 66.67. */
export const percentOf = (ratio: number): number => Number((ratio * 100).toFixed(2));

export const draftOfTemplate = (t: Template): TemplateDraft => ({
  titleEn: t.title.en,
  titleSv: t.title.sv,
  minutes: String(Math.round(t.durationSec / 60)),
  questionCount: String(t.questionCount),
  passPercent: String(percentOf(t.passRatio)),
  topicIds: (t.selection?.topicIds ?? []).join(', '),
  types: [...(t.selection?.types ?? [])],
  premium: t.premium,
});
