import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { s3ArtifactStore } from '@qmath/modules/exams/ai-grading';
import { createExamsConsumer } from '@qmath/modules/exams/events';
import type { ExamContentSource } from '@qmath/modules/exams/templates';

type Consume = ReturnType<typeof createExamsConsumer>;

// shortcut: content does not export its exam-item reader yet, so content.published fails closed (retried, then dead-lettered, replayable); wire content's ExamContentSource here once it lands.
const contentUnavailable: ExamContentSource = {
  question: () => Promise.reject(new Error('content exam-item reader is not wired')),
  template: () => Promise.reject(new Error('content exam-item reader is not wired')),
};

let consumer: Consume | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): ReturnType<Consume> {
  consumer ??= createExamsConsumer({
    db: createModuleDb('exams'),
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    // The generic Storage writer; the exams handler names its own key (staging/{exportRequestId}/exams.json).
    writeExportPart: s3ExportWriter(),
    deleteUserArtifacts: s3ArtifactStore().deleteUser,
    content: contentUnavailable,
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
