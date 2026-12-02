import { Duration } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { Aspects } from 'aws-cdk-lib';
import { RetentionDays } from 'aws-cdk-lib/aws-logs';
import { AwsSolutionsChecks, ServerlessChecks } from 'cdk-nag';
import { describe, expect, it } from 'vitest';
import { HANDLER_ENTRY, LOCK_FILE, testStack } from './fixtures/synth.js';
import { defaultLogRetention, QmathMonitoredFunction, type QmathMonitoredFunctionProps } from './monitored-function.js';

const base: QmathMonitoredFunctionProps = {
  env: 'prod',
  module: 'profile',
  name: 'api',
  entry: HANDLER_ENTRY,
  depsLockFilePath: LOCK_FILE,
  bundling: { assetHash: 'fixed-for-tests' },
};

function build(overrides: Partial<QmathMonitoredFunctionProps> = {}, id = 'Fn') {
  const t = testStack();
  const fn = new QmathMonitoredFunction(t.stack, id, { ...base, ...overrides });
  return { ...t, fn, template: Template.fromStack(t.stack) };
}

describe('QmathMonitoredFunction defaults', () => {
  const { template } = build();

  it('is a nodejs24.x arm64 function named qmath-{env}-{module}-{name}', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'qmath-prod-profile-api',
      Runtime: 'nodejs24.x',
      Architectures: ['arm64'],
      Handler: 'index.handler',
      MemorySize: 256,
      Timeout: 10,
            LoggingConfig: { LogFormat: 'JSON', LogGroup: Match.anyValue() },
    });
  });

  it('leaves tracing at the Lambda default (pass-through) and grants no X-Ray actions', () => {
    const fn = Object.values(template.findResources('AWS::Lambda::Function'))[0];
    expect(fn?.Properties).not.toHaveProperty('TracingConfig');
    expect(JSON.stringify(template.findResources('AWS::IAM::Policy'))).not.toContain('xray:');
  });

  it('has a live alias on a published version', () => {
    template.resourceCountIs('AWS::Lambda::Alias', 1);
    template.hasResourceProperties('AWS::Lambda::Alias', { Name: 'live' });
    template.resourceCountIs('AWS::Lambda::Version', 1);
  });

  it('has an explicit log group with retention', () => {
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/lambda/qmath-prod-profile-api',
      RetentionInDays: 30,
    });
  });

  it('sets Powertools environment and ESM bundling inputs', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: {
          POWERTOOLS_SERVICE_NAME: 'profile',
          POWERTOOLS_METRICS_NAMESPACE: 'Qmath',
          POWERTOOLS_LOG_LEVEL: 'INFO',
          POWERTOOLS_LOGGER_SAMPLE_RATE: '0.01',
          NODE_OPTIONS: '--enable-source-maps',
        },
      },
    });
  });

  it('tags the function with qmath:module', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Tags: Match.arrayWith([{ Key: 'qmath:module', Value: 'profile' }]),
    });
  });

  it('creates no alarms and no reserved concurrency unless asked', () => {
    template.resourceCountIs('AWS::CloudWatch::Alarm', 0);
    const fn = Object.values(template.findResources('AWS::Lambda::Function'))[0];
    expect(fn?.Properties).not.toHaveProperty('ReservedConcurrentExecutions');
  });

  it('gives the role write access to its own log group only', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          {
            Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
            Effect: 'Allow',
            Resource: { 'Fn::GetAtt': [Match.stringLikeRegexp('LogGroup'), 'Arn'] },
          },
        ],
      },
    });
    template.resourceCountIs('AWS::IAM::Role', 1);
    const role = Object.values(template.findResources('AWS::IAM::Role'))[0];
    expect(role?.Properties).not.toHaveProperty('ManagedPolicyArns');
  });

  it('matches the snapshot', () => {
    const json = JSON.parse(JSON.stringify(template.toJSON()).replace(/[0-9a-f]{64}\.zip/g, 'ASSET.zip'));
    expect(json).toMatchSnapshot();
  });
});

describe('QmathMonitoredFunction options', () => {
  it('applies reserved concurrency', () => {
    build({ reservedConcurrentExecutions: 50 }).template.hasResourceProperties('AWS::Lambda::Function', {
      ReservedConcurrentExecutions: 50,
    });
  });

  it('turns on active X-Ray tracing and grants the trace actions', () => {
    const { template } = build({ xray: true, module: 'tutor' });
    template.hasResourceProperties('AWS::Lambda::Function', { TracingConfig: { Mode: 'Active' } });
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          { Action: ['xray:PutTraceSegments', 'xray:PutTelemetryRecords'], Effect: 'Allow', Resource: '*' },
        ]),
      },
    });
  });

  it('creates error and throttle alarms on the live alias when asked', () => {
    const { template } = build({ functionAlarms: true });
    template.resourceCountIs('AWS::CloudWatch::Alarm', 2);
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'Errors',
      Namespace: 'AWS/Lambda',
      Threshold: 1,
      TreatMissingData: 'notBreaching',
      Dimensions: Match.arrayWith([{ Name: 'Resource', Value: Match.anyValue() }]),
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', { MetricName: 'Throttles' });
  });

  it('encrypts the log group with the given key', () => {
    const t = testStack();
    new QmathMonitoredFunction(t.stack, 'Fn', { ...base, logEncryptionKey: t.key });
    Template.fromStack(t.stack).hasResourceProperties('AWS::Logs::LogGroup', { KmsKeyId: Match.anyValue() });
  });

  it('accepts memory, timeout and extra environment', () => {
    build({ memorySize: 512, timeout: Duration.seconds(125), environment: { TABLE_NAME: 't' } }).template.hasResourceProperties(
      'AWS::Lambda::Function',
      { MemorySize: 512, Timeout: 125, Environment: { Variables: Match.objectLike({ TABLE_NAME: 't' }) } },
    );
  });

  it('lets the caller override log retention', () => {
    build({ logRetention: RetentionDays.THREE_MONTHS }).template.hasResourceProperties('AWS::Logs::LogGroup', {
      RetentionInDays: 90,
    });
  });
});

describe('log retention defaults (README §13)', () => {
  it.each([
    ['dev', 'billing', 'webhook', RetentionDays.ONE_WEEK],
    ['dev', 'content', 'api', RetentionDays.ONE_WEEK],
    ['prod', 'profile', 'api', RetentionDays.ONE_MONTH],
    ['prod', 'exams', 'api', RetentionDays.ONE_MONTH],
    ['prod', 'content', 'api', RetentionDays.TWO_WEEKS],
    ['prod', 'analytics', 'ingest', RetentionDays.TWO_WEEKS],
    ['prod', 'analytics', 'transform', RetentionDays.ONE_MONTH],
    ['prod', 'billing', 'webhook', RetentionDays.THREE_MONTHS],
    ['prod', 'admin', 'api', RetentionDays.THREE_MONTHS],
  ] as const)('%s %s-%s', (env, module, name, expected) => {
    expect(defaultLogRetention(env, module, name)).toBe(expected);
  });
});

describe('QmathMonitoredFunction validation', () => {
  it('rejects bad names, modules and environments', () => {
    const t = testStack();
    expect(() => new QmathMonitoredFunction(t.stack, 'A', { ...base, name: 'Bad_Name' })).toThrow(/Invalid function name/);
    expect(() => new QmathMonitoredFunction(t.stack, 'B', { ...base, module: 'nope' as never })).toThrow(/Invalid module/);
    expect(() => new QmathMonitoredFunction(t.stack, 'C', { ...base, env: 'staging' as never })).toThrow(/Invalid environment/);
  });

  it('rejects names over 64 characters', () => {
    const t = testStack();
    expect(() => new QmathMonitoredFunction(t.stack, 'A', { ...base, name: 'x'.repeat(60) })).toThrow(/exceeds 64/);
  });

  it('rejects zero reserved concurrency', () => {
    const t = testStack();
    expect(() => new QmathMonitoredFunction(t.stack, 'A', { ...base, reservedConcurrentExecutions: 0 })).toThrow(/at least 1/);
  });
});

describe('cdk-nag', () => {
  it.each([false, true])('passes AwsSolutions and Serverless checks with xray=%s', (xray) => {
    const t = testStack();
    new QmathMonitoredFunction(t.stack, 'Fn', { ...base, xray, reservedConcurrentExecutions: 10 });
    Aspects.of(t.stack).add(new AwsSolutionsChecks({ verbose: true }));
    Aspects.of(t.stack).add(new ServerlessChecks({ verbose: true }));
    const errors = Annotations.fromStack(t.stack).findError('*', Match.stringLikeRegexp('.*'));
    expect(errors.map((e) => e.entry.data)).toEqual([]);
  });
});
