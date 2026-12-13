import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createAdaptiveConsumer } from '@qmath/modules/adaptive/events';
import type { Learner } from '@qmath/modules/adaptive/events';

type Consume = ReturnType<typeof createAdaptiveConsumer>;

// shortcut: the adaptive engine (ADP-03) is not on main yet, so the learning events fail closed (retried, then dead-lettered, replayable); wire the engine here once it lands.
const engineMissing = () => Promise.reject(new Error('adaptive engine is not wired'));
const learnerUnavailable: Learner = {
  applyExerciseAttempt: engineMissing,
  applyExamGraded: engineMissing,
  applyLessonCompleted: engineMissing,
  applyStreak: engineMissing,
  refreshRecommendations: engineMissing,
};

let consumer: Consume | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): ReturnType<Consume> {
  consumer ??= createAdaptiveConsumer({
    db: createModuleDb('adaptive'),
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    // The generic `gdpr-exports` writer; it writes only the object the adaptive handler hands it.
    writeExportPart: s3ExportWriter(),
    learner: learnerUnavailable,
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
