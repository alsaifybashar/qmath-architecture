import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createExamsConsumer } from '@qmath/modules/exams/events';
import { createExamContentSource } from '@qmath/modules/content/exam-source';

type Consume = ReturnType<typeof createExamsConsumer>;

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
    // Content's reader on content's own role: exams never reads content tables (README §4.3).
    content: createExamContentSource(createModuleDb('content'), logJson),
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
