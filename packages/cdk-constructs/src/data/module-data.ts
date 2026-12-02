import { RemovalPolicy, Stack, Tags } from 'aws-cdk-lib';
import {
  AttributeType,
  BillingMode,
  Table,
  TableClass,
  TableEncryption,
  StreamViewType,
} from 'aws-cdk-lib/aws-dynamodb';
import type { CfnTable } from 'aws-cdk-lib/aws-dynamodb';
import type { IKey } from 'aws-cdk-lib/aws-kms';
import { Construct } from 'constructs';
import {
  assertEnv,
  assertModule,
  assertSegment,
  type EnvName,
  type QmathModule,
  TAG_BACKUP,
  TAG_MODULE,
} from '../function/naming.js';

/** Backup tier (README §12.2, ADR-0039): A = AWS Backup plan plus PITR, B = PITR only. */
export type BackupTier = 'A' | 'B';

export const PARTITION_KEY = 'pk';
export const SORT_KEY = 'sk';
export const TTL_ATTRIBUTE = 'ttl';
export const PITR_RECOVERY_DAYS = 35;
export const DEFAULT_MAX_READ_REQUEST_UNITS = 2000;
export const DEFAULT_MAX_WRITE_REQUEST_UNITS = 1000;

export interface QmathModuleDataProps {
  readonly env: EnvName;
  /** Owning module; sets the `qmath:module` tag. */
  readonly module: QmathModule;
  /**
   * Table name segment: `qmath-{env}-{tableName}` (README §4.4). Defaults to the module name. The
   * analytics-owned pseudonym table passes `pseudonym`.
   */
  readonly tableName?: string;
  /** Tier A: profile, billing, exams, content, adaptive, planner, gamification, admin, tutor. Tier B: the rest. */
  readonly backupTier: BackupTier;
  /**
   * Customer-managed key from the `-Security` stack. Contract (README §4.4): `qmath-pii` for every
   * table except the pseudonym table (`tableName: 'pseudonym'`), which must use `qmath-pseudo`.
   * The construct cannot tell the keys apart, so the calling stack must pass the right one.
   */
  readonly encryptionKey: IKey;
  /** Table-level on-demand cost guard. Default 2,000 (README §4.4). */
  readonly maxReadRequestUnits?: number;
  /** Table-level on-demand cost guard. Default 1,000 (README §4.4). */
  readonly maxWriteRequestUnits?: number;
  /** Adds a NEW_IMAGE stream for the transactional outbox relay (ADR-0010, ADR-0033). */
  readonly outboxStream?: boolean;
}

/**
 * The `{Module}-Data` table (README §4.4, ADR-0011): on-demand, single-table (`pk`/`sk`, TTL on `ttl`),
 * max-throughput guard, PITR 35 days in every environment (ADR-0030), deletion protection, RETAIN,
 * a customer-managed key and the `qmath:module` and `qmath:backup` tags.
 */
export class QmathModuleData extends Construct {
  readonly table: Table;

  constructor(scope: Construct, id: string, props: QmathModuleDataProps) {
    super(scope, id);
    assertEnv(props.env);
    assertModule(props.module);
    const base = props.tableName ?? props.module;
    assertSegment(base, 'table name');
    if (base === 'pseudonym' && props.outboxStream === true) {
      throw new Error('The pseudonym table has no stream (README §4.4, ADR-0028)');
    }
    const maxRead = props.maxReadRequestUnits ?? DEFAULT_MAX_READ_REQUEST_UNITS;
    const maxWrite = props.maxWriteRequestUnits ?? DEFAULT_MAX_WRITE_REQUEST_UNITS;
    for (const [what, units] of [['maxReadRequestUnits', maxRead], ['maxWriteRequestUnits', maxWrite]] as const) {
      if (!Number.isInteger(units) || units < 1) throw new Error(`${what} must be a positive integer`);
    }

    this.table = new Table(this, 'Table', {
      tableName: `qmath-${props.env}-${base}`,
      partitionKey: { name: PARTITION_KEY, type: AttributeType.STRING },
      sortKey: { name: SORT_KEY, type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      maxReadRequestUnits: maxRead,
      maxWriteRequestUnits: maxWrite,
      tableClass: TableClass.STANDARD,
      pointInTimeRecoverySpecification: {
        pointInTimeRecoveryEnabled: true,
        recoveryPeriodInDays: PITR_RECOVERY_DAYS,
      },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
      encryption: TableEncryption.CUSTOMER_MANAGED,
      encryptionKey: props.encryptionKey,
      timeToLiveAttribute: TTL_ATTRIBUTE,
      ...(props.outboxStream === true ? { stream: StreamViewType.NEW_IMAGE } : {}),
    });

    if (base === 'pseudonym') {
      this.node.addValidation({
        validate: () => {
          const cfn = this.table.node.defaultChild as CfnTable;
          const stack = Stack.of(this);
          const gsi = stack.resolve(cfn.globalSecondaryIndexes) as unknown[] | undefined;
          const lsi = stack.resolve(cfn.localSecondaryIndexes) as unknown[] | undefined;
          const errors: string[] = [];
          if (gsi && gsi.length > 0) errors.push('The pseudonym table has no reverse index: remove the GSI (README §4.4, ADR-0028)');
          if (lsi && lsi.length > 0) errors.push('The pseudonym table has no reverse index: remove the LSI (README §4.4, ADR-0028)');
          if (cfn.streamSpecification !== undefined) errors.push('The pseudonym table has no stream (README §4.4, ADR-0028)');
          return errors;
        },
      });
    }

    Tags.of(this.table).add(TAG_MODULE, props.module);
    Tags.of(this.table).add(TAG_BACKUP, props.backupTier);
  }
}
