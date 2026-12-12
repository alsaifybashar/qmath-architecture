import { S3Client } from '@aws-sdk/client-s3';
import { createModuleDb } from '@qmath/modules';
import { awsCredentialsProvider } from '@vercel/functions/oidc';
// Relative path until `@qmath/modules` exports `./admin` (see .factory/notes.md).
import { createAuditExportCron, s3AuditCopyStore } from '../../../../../../../packages/modules/dist/admin/index.js';

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

type AuditExport = ReturnType<typeof createAuditExportCron>;
let job: AuditExport | undefined;

/** Built on first use so `next build` needs no settings. The S3 client assumes the admin runtime role through Vercel OIDC. */
export function auditExport(request: Request): ReturnType<AuditExport> {
  job ??= createAuditExportCron({
    db: createModuleDb('admin'),
    store: s3AuditCopyStore(
      new S3Client({ region: required('AWS_REGION'), credentials: awsCredentialsProvider({ roleArn: required('AWS_ROLE_ARN') }) }),
      required('AUDIT_BUCKET'),
    ),
    secret: () => process.env['CRON_SECRET'],
  });
  return job(request);
}
