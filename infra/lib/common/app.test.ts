import { Aspects, Stack, type Stage } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { Bucket } from 'aws-cdk-lib/aws-s3';
import { AwsSolutionsChecks, ServerlessChecks } from 'cdk-nag';
import { describe, expect, it } from 'vitest';
import { ACCOUNTS } from '../../config/accounts.js';
import { createApp } from './app.js';

function stage(app: ReturnType<typeof createApp>, env: string): Stage {
  const found = app.node.children.find((c) => c.node.id === `Qmath-${env}`);
  if (!found) throw new Error(`stage Qmath-${env} missing`);
  return found as Stage;
}

describe('createApp', () => {
  it('creates dev and prod stages by default', () => {
    const app = createApp();
    expect(app.node.children.map((c) => c.node.id).sort()).toEqual(['Qmath-dev', 'Qmath-prod']);
  });

  it('creates only the selected environment', () => {
    expect(createApp('dev').node.children.map((c) => c.node.id)).toEqual(['Qmath-dev']);
  });

  it('synthesizes dev into the dev account and prod into the prod account, never crossed', () => {
    const assembly = createApp().synth();
    const stacksOf = (env: string) => assembly.getNestedAssembly(`assembly-Qmath-${env}`).stacksRecursively;

    const dev = stacksOf('dev');
    const prod = stacksOf('prod');
    expect(dev.length).toBeGreaterThan(0);
    expect(prod.length).toBeGreaterThan(0);

    for (const s of dev) {
      expect(s.environment.account).toBe(ACCOUNTS.dev);
      expect(s.environment.account).not.toBe(ACCOUNTS.prod);
      expect(s.environment.region).toBe('eu-north-1');
      expect(s.stackName).toMatch(/^Qmath-dev-/);
    }
    for (const s of prod) {
      expect(s.environment.account).toBe(ACCOUNTS.prod);
      expect(s.environment.account).not.toBe(ACCOUNTS.dev);
      expect(s.environment.region).toBe('eu-north-1');
      expect(s.stackName).toMatch(/^Qmath-prod-/);
    }
  });

  it('does not leak the other environment account id into templates', () => {
    const app = createApp();
    const assembly = app.synth();
    const json = (env: string) =>
      JSON.stringify(assembly.getNestedAssembly(`assembly-Qmath-${env}`).stacksRecursively.map((s) => s.template));
    expect(json('dev')).not.toContain(ACCOUNTS.prod);
    expect(json('prod')).not.toContain(ACCOUNTS.dev);
  });

  it('publishes the environment marker under the SSM naming scheme with default tags', () => {
    const app = createApp();
    const config = stage(app, 'prod').node.findChild('Config') as Stack;
    const template = Template.fromStack(config);
    template.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/qmath/prod/platform/environment',
      Value: 'prod',
      Tags: Match.objectLike({ 'qmath:env': 'prod', 'qmath:module': 'platform' }),
    });
  });
});

describe('nag aspects', () => {
  it('attaches AwsSolutions and Serverless checks to every stage', () => {
    const app = createApp();
    for (const env of ['dev', 'prod']) {
      const aspects = Aspects.of(stage(app, env)).all;
      expect(aspects.some((a) => a instanceof AwsSolutionsChecks)).toBe(true);
      expect(aspects.some((a) => a instanceof ServerlessChecks)).toBe(true);
    }
  });

  it('reports an error for a non-compliant resource added to a stage', () => {
    const app = createApp('dev');
    const probe = new Stack(stage(app, 'dev'), 'Probe');
    new Bucket(probe, 'Open');
    app.synth();
    const errors = Annotations.fromStack(probe).findError('*', Match.stringLikeRegexp('AwsSolutions-S1'));
    expect(errors.length).toBeGreaterThan(0);
  });
});
