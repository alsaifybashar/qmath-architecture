import type { AdaptiveComponents, GamificationComponents } from '@qmath/contracts/api';
import type { Locale } from '../../../i18n/config';
import type { Topics } from '../../dashboard/api';
import { practiceHref } from '../../lessons/bundles';
import { lastDay, weekNumber } from '../layout';
import type { TopicLessons } from '../../search/topic-lessons';
import type { IslandMessages } from '../messages';

type Schemas = GamificationComponents['schemas'];
export type IslandSummary = Schemas['IslandSummary'];
export type IslandPage = Schemas['IslandPage'];
export type IslandReview = Schemas['IslandReview'];
export type TopicMastery = AdaptiveComponents['schemas']['TopicMastery'];

/** From here a topic is strong (ADR-0059). */
const STRONG = 0.7;
const SHOWN = 3;

export const mapHref = (locale: Locale) => `/${locale}/island/map`;
export const reviewHref = (locale: Locale, weekStart: string) => `/${locale}/island/review/${encodeURIComponent(weekStart)}`;

/** As in "Week 51, 14 – 20 Dec". */
export const weekName = (weekStart: string, locale: Locale, m: IslandMessages) =>
  m.week(weekNumber(weekStart), new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).formatRange(new Date(weekStart), lastDay(weekStart)));

/** The week is over in Stockholm, so its island is finished. */
export const isOver = (weekStart: string, now = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(now) > lastDay(weekStart).toISOString().slice(0, 10);

export const isWeak = (t: TopicMastery) => t.mastery < STRONG;

/** The weakest topics that are not strong yet, weakest first: with practice, or with the first lesson of a topic without exercises. */
export function toRepeat(mastery: readonly TopicMastery[], listed: Topics, lessonsOf: TopicLessons, locale: Locale): { topicId: string; title: string; href: string; lesson: boolean }[] {
  return mastery
    .filter(isWeak)
    .sort((a, b) => a.mastery - b.mastery)
    .flatMap(({ topicId }) => {
      const topic = listed.get(topicId);
      if (!topic) return [];
      const lesson = topic.hasExercises === false;
      const href = lesson ? lessonsOf(topic.courseId, topic.title)[0]?.href : practiceHref(locale, topic.courseId, topicId);
      return href === undefined ? [] : [{ topicId, title: topic.title, href, lesson }];
    })
    .slice(0, SHOWN);
}
