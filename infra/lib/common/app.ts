import { App } from 'aws-cdk-lib';
import { resolveEnvConfigs } from '../../config/index.js';
import { ConfigStack } from './config-stack.js';
import { QmathStage } from './stage.js';

/** `selection` is the `-c env=` context value: `dev`, `prod`, or unset for both. */
export function createApp(selection?: string): App {
  const app = new App();
  const envSelection = selection ?? (app.node.tryGetContext('env') as string | undefined);
  for (const config of resolveEnvConfigs(envSelection)) {
    new ConfigStack(new QmathStage(app, config), config);
  }
  return app;
}
