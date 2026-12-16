import type { HttpResult } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { s3ExportWriter } from '@qmath/modules/content/privacy';
import { createExamsConsumer } from '@qmath/modules/exams/events';
import { examsMaintenance, reportExamsError } from '@qmath/modules/exams/ops';
import { createExamContentSource } from '@qmath/modules/content/exam-source';
import { consumerSecrets, guardConsumer } from '../../jobs/internal';

let consumer: ((request: Request) => Promise<HttpResult>) | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): Promise<HttpResult> {
  if (!consumer) {
    const db = createModuleDb('exams');
    consumer = guardConsumer(
      'exams',
      examsMaintenance(db),
      (error) => reportExamsError(error),
      createExamsConsumer({
        db,
        secrets: consumerSecrets,
        // The generic Storage writer; the exams handler names its own key (staging/{exportRequestId}/exams.json).
        writeExportPart: s3ExportWriter(),
        // Content's reader on content's own role: exams never reads content tables (README §4.3).
        content: createExamContentSource(createModuleDb('content'), logJson),
        log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
      }),
    );
  }
  return consumer(request);
}
