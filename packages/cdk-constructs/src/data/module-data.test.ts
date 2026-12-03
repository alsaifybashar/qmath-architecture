import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { Aspects } from 'aws-cdk-lib';
import { AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { AwsSolutionsChecks, ServerlessChecks } from 'cdk-nag';
import { describe, expect, it } from 'vitest';
import { testStack } from '../function/fixtures/synth.js';
import { QmathModuleData, type QmathModuleDataProps } from './module-data.js';

function build(overrides: Partial<QmathModuleDataProps> = {}) {
  const t = testStack();
  const data = new QmathModuleData(t.stack, 'Data', {
    env: 'prod',
    module: 'profile',
    backupTier: 'A',
    encryptionKey: t.key,
    ...overrides,
  });
  return { ...t, data, template: Template.fromStack(t.stack) };
}

describe('QmathModuleData defaults (README §4.4)', () => {
  const { template } = build();

  it('is an on-demand table named qmath-{env}-{module} with a max-throughput guard of 2,000/1,000', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'qmath-prod-profile',
      BillingMode: 'PAY_PER_REQUEST',
      OnDemandThroughput: { MaxReadRequestUnits: 2000, MaxWriteRequestUnits: 1000 },
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
  });

  it('has PITR for 35 days and deletion protection', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true, RecoveryPeriodInDays: 35 },
      DeletionProtectionEnabled: true,
    });
  });

  it('is encrypted with the customer-managed key', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      SSESpecification: { SSEEnabled: true, SSEType: 'KMS', KMSMasterKeyId: Match.anyValue() },
    });
  });

  it('is retained on stack deletion and replacement', () => {
    template.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' });
  });

  it('is tagged with qmath:module and qmath:backup', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      Tags: Match.arrayWith([
        { Key: 'qmath:backup', Value: 'A' },
        { Key: 'qmath:module', Value: 'profile' },
      ]),
    });
  });

  it('has no stream and no GSI by default', () => {
    const table = Object.values(template.findResources('AWS::DynamoDB::Table'))[0];
    expect(table?.Properties).not.toHaveProperty('StreamSpecification');
    expect(table?.Properties).not.toHaveProperty('GlobalSecondaryIndexes');
  });

  it('matches the snapshot', () => {
    expect(template.toJSON()).toMatchSnapshot();
  });
});

describe('QmathModuleData options', () => {
  it('has PITR in dev too (ADR-0030)', () => {
    build({ env: 'dev' }).template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'qmath-dev-profile',
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true, RecoveryPeriodInDays: 35 },
      DeletionProtectionEnabled: true,
    });
  });

  it('adds a NEW_IMAGE stream for the outbox', () => {
    const { template, data } = build({ outboxStream: true });
    template.hasResourceProperties('AWS::DynamoDB::Table', { StreamSpecification: { StreamViewType: 'NEW_IMAGE' } });
    expect(data.table.tableStreamArn).toBeDefined();
  });

  it('overrides the cost guard', () => {
    build({ maxReadRequestUnits: 5000, maxWriteRequestUnits: 2500 }).template.hasResourceProperties('AWS::DynamoDB::Table', {
      OnDemandThroughput: { MaxReadRequestUnits: 5000, MaxWriteRequestUnits: 2500 },
    });
  });

  it('names the pseudonym table and tags it with tier B and the analytics module', () => {
    build({ module: 'analytics', tableName: 'pseudonym', backupTier: 'B' }).template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'qmath-prod-pseudonym',
      Tags: Match.arrayWith([
        { Key: 'qmath:backup', Value: 'B' },
        { Key: 'qmath:module', Value: 'analytics' },
      ]),
    });
  });
});

describe('QmathModuleData encryption key', () => {
  it('encrypts the pseudonym table with the key passed in', () => {
    const { t, template } = (() => {
      const x = testStack();
      new QmathModuleData(x.stack, 'Data', {
        env: 'prod', module: 'analytics', tableName: 'pseudonym', backupTier: 'B', encryptionKey: x.key,
      });
      return { t: x, template: Template.fromStack(x.stack) };
    })();
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'qmath-prod-pseudonym',
      SSESpecification: { SSEEnabled: true, SSEType: 'KMS', KMSMasterKeyId: t.stack.resolve(t.key.keyArn) },
    });
  });
});

describe('QmathModuleData validation', () => {
  it('rejects a stream on the pseudonym table', () => {
    const t = testStack();
    expect(
      () =>
        new QmathModuleData(t.stack, 'Data', {
          env: 'prod',
          module: 'analytics',
          tableName: 'pseudonym',
          backupTier: 'B',
          encryptionKey: t.key,
          outboxStream: true,
        }),
    ).toThrow(/no stream/);
  });

  it('fails synth when a GSI or LSI is added to the pseudonym table', () => {
    const mk = () => {
      const t = testStack();
      const data = new QmathModuleData(t.stack, 'Data', {
        env: 'prod', module: 'analytics', tableName: 'pseudonym', backupTier: 'B', encryptionKey: t.key,
      });
      return { t, data };
    };
    const g = mk();
    g.data.table.addGlobalSecondaryIndex({ indexName: 'rev', partitionKey: { name: 'pseudoId', type: AttributeType.STRING } });
    expect(() => Template.fromStack(g.t.stack)).toThrow(/no reverse index: remove the GSI/);
    const l = mk();
    l.data.table.addLocalSecondaryIndex({ indexName: 'lsi', sortKey: { name: 'x', type: AttributeType.STRING } });
    expect(() => Template.fromStack(l.t.stack)).toThrow(/no reverse index: remove the LSI/);
  });

  it('allows a GSI on other tables', () => {
    const { t, data } = (() => {
      const x = testStack();
      return { t: x, data: new QmathModuleData(x.stack, 'Data', { env: 'prod', module: 'billing', backupTier: 'A', encryptionKey: x.key }) };
    })();
    data.table.addGlobalSecondaryIndex({ indexName: 'stripe', partitionKey: { name: 'gsi1pk', type: AttributeType.STRING } });
    Template.fromStack(t.stack).hasResourceProperties('AWS::DynamoDB::Table', { GlobalSecondaryIndexes: Match.anyValue() });
  });

  it('rejects unknown modules and environments and bad names', () => {
    const t = testStack();
    const ok = { env: 'prod', module: 'profile', backupTier: 'A', encryptionKey: t.key } as const;
    expect(() => new QmathModuleData(t.stack, 'A', { ...ok, module: 'nope' as never })).toThrow(/Invalid module/);
    expect(() => new QmathModuleData(t.stack, 'B', { ...ok, env: 'staging' as never })).toThrow(/Invalid environment/);
    expect(() => new QmathModuleData(t.stack, 'C', { ...ok, tableName: 'Bad Name' })).toThrow(/Invalid table name/);
  });

  it('rejects non-positive throughput guards', () => {
    const t = testStack();
    const ok = { env: 'prod', module: 'profile', backupTier: 'A', encryptionKey: t.key } as const;
    expect(() => new QmathModuleData(t.stack, 'A', { ...ok, maxReadRequestUnits: 0 })).toThrow(/maxReadRequestUnits/);
    expect(() => new QmathModuleData(t.stack, 'B', { ...ok, maxWriteRequestUnits: 1.5 })).toThrow(/maxWriteRequestUnits/);
  });
});

describe('cdk-nag', () => {
  it.each([false, true])('passes AwsSolutions with outboxStream=%s', (outboxStream) => {
    const t = testStack();
    new QmathModuleData(t.stack, 'Data', { env: 'prod', module: 'billing', backupTier: 'A', encryptionKey: t.key, outboxStream });
    Aspects.of(t.stack).add(new AwsSolutionsChecks({ verbose: true }));
    Aspects.of(t.stack).add(new ServerlessChecks({ verbose: true }));
    const errors = Annotations.fromStack(t.stack).findError('*', Match.stringLikeRegexp('.*'));
    expect(errors.map((e) => e.entry.data)).toEqual([]);
  });
});
