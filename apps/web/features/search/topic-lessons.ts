'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useShown } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { lessonHref, loadBundle } from '../lessons/bundles';
import { isSearchFile, lessonsOfTopic, searchPath, type SearchLesson } from './search';

export interface TopicLesson {
  title: string;
  href: string;
}
/** The lessons of a topic by its name in the catalogue of the same language, first the one to read first. */
export interface TopicLessons {
  (courseId: string, topic: string | undefined): TopicLesson[];
  /** The search file is on its way, so "no lessons" is not an answer yet. */
  loading?: boolean;
}

const FILE_MS = 10_000;

/** Loads the search file once, when it is first `wanted`. Finds nothing until it is there, or when it is late or fails. */
export function useTopicLessons(locale: Locale, wanted: boolean): TopicLessons {
  const billing = useShown('billing');
  const [lessons, setLessons] = useState<readonly SearchLesson[]>();
  const asked = useRef(false);
  useEffect(() => {
    if (!wanted || asked.current) return;
    asked.current = true;
    void loadBundle(searchPath(locale), isSearchFile, (path, init) => fetch(path, { ...init, signal: AbortSignal.timeout(FILE_MS) })).then((file) => {
      setLessons(file.state === 'ok' ? file.data.lessons : []);
    });
  }, [locale, wanted]);
  return useMemo(() => {
    const find = (courseId: string, topic: string | undefined): TopicLesson[] =>
      topic === undefined ? [] : lessonsOfTopic(lessons ?? [], courseId, topic, billing).map((l) => ({ title: l.title, href: lessonHref(locale, l.courseId, l.lessonId) }));
    return Object.assign(find, { loading: wanted && lessons === undefined });
  }, [lessons, billing, locale, wanted]);
}
