import { fileURLToPath } from 'node:url';
import { App, Stack } from 'aws-cdk-lib';
import { Key } from 'aws-cdk-lib/aws-kms';

export const HANDLER_ENTRY = fileURLToPath(new URL('./handler.ts', import.meta.url));
export const LOCK_FILE = fileURLToPath(new URL('../../../../../pnpm-lock.yaml', import.meta.url));

/** A stack with a synthetic account and a fixed asset hash so snapshots stay stable. */
export function testStack(): { app: App; stack: Stack; key: Key } {
  const app = new App();
  const stack = new Stack(app, 'Test', { env: { account: '111111111111', region: 'eu-north-1' } });
  const key = new Key(stack, 'Key', { enableKeyRotation: true });
  return { app, stack, key };
}
