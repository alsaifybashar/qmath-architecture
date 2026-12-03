import { Duration, RemovalPolicy, Tags } from 'aws-cdk-lib';
import { Alarm, ComparisonOperator, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { IKey } from 'aws-cdk-lib/aws-kms';
import {
  Alias,
  Architecture,
  type ICodeSigningConfig,
  type IVersion,
  LoggingFormat,
  Runtime,
  Tracing,
} from 'aws-cdk-lib/aws-lambda';
import { type BundlingOptions, NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import { QmathModuleAlarms, RUNBOOK_ID } from './module-alarms.js';
import { assertEnv, assertModule, assertSegment, type EnvName, type QmathModule, resourceName, TAG_MODULE } from './naming.js';

export const LIVE_ALIAS_NAME = 'live';
export const METRICS_NAMESPACE = 'Qmath';
const MAX_FUNCTION_NAME_LENGTH = 64;

/**
 * Log retention by environment and function (README §13): dev 7 d; prod 30 d, except content and
 * analytics-ingest 14 d and billing and admin 90 d.
 */
export function defaultLogRetention(env: EnvName, module: QmathModule, name: string): RetentionDays {
  if (env === 'dev') return RetentionDays.ONE_WEEK;
  if (module === 'billing' || module === 'admin') return RetentionDays.THREE_MONTHS;
  if (module === 'content' || (module === 'analytics' && name === 'ingest')) return RetentionDays.TWO_WEEKS;
  return RetentionDays.ONE_MONTH;
}

/** ADR-0022: X-Ray is active only on tutor, exams, billing webhook and notifications. */
export function xrayAllowed(module: QmathModule, name: string): boolean {
  return module === 'tutor' || module === 'exams' || module === 'notifications' || (module === 'billing' && name === 'webhook');
}

export interface QmathMonitoredFunctionProps {
  readonly env: EnvName;
  readonly module: QmathModule;
  /** Last segment of the function name: `qmath-{env}-{module}-{name}`. */
  readonly name: string;
  readonly entry: string;
  /** Exported handler name in `entry`. Default `handler`. */
  readonly handler?: string;
  readonly description?: string;
  /** Default 256 MB. */
  readonly memorySize?: number;
  /** Default 10 s. Keep it inside the ADR-0032 timeout budget. */
  readonly timeout?: Duration;
  readonly environment?: Record<string, string>;
  /**
   * Reserved concurrency (README §8). Omit only for functions capped another way, such as an
   * event source mapping with `MaximumConcurrency`, or the pre-token trigger (ADR-0028).
   */
  readonly reservedConcurrentExecutions?: number;
  /** Active X-Ray tracing. Opt in only on tutor, exams, billing webhook and notifications (ADR-0022). */
  readonly xray?: boolean;
  /** Overrides the default from {@link defaultLogRetention}. */
  readonly logRetention?: RetentionDays;
  /** CMK for the log group (`qmath-pii`). */
  readonly logEncryptionKey?: IKey;
  /**
   * Log group removal policy. Default DESTROY: function stacks are stateless (`{Module}-Svc`, ADR-0023),
   * and a retained group blocks a redeploy with a name collision.
   */
  readonly logRemovalPolicy?: RemovalPolicy;
  /**
   * Runbook linked from every alarm description, `RB-nn` or `PB-nn` (ADR-0040). Every function of a
   * module must pass the same value: the module-level alarms carry one link.
   */
  readonly runbookId: string;
  /**
   * An extra Errors and Throttles alarm pair for this function alone. Off by default: the module-level
   * alarms from {@link QmathModuleAlarms} are always created (ADR-0030, README §14.2).
   */
  readonly functionAlarms?: boolean;
  readonly codeSigningConfig?: ICodeSigningConfig;
  readonly bundling?: BundlingOptions;
  readonly depsLockFilePath?: string;
  readonly projectRoot?: string;
}

/**
 * A Node.js 24 arm64 Lambda with a `live` alias, an explicit log group with retention, JSON logs,
 * Powertools environment, its own least-privilege role, optional X-Ray and registration with the
 * module-level Errors and Throttles alarms (README §13, §14.2, ADR-0030). The task text says Node 22;
 * ADR-0040 (Accepted, "Maintenance plan": standardise on `nodejs24.x`) supersedes it.
 * Integrations and grants for callers use {@link QmathMonitoredFunction.alias}.
 */
export class QmathMonitoredFunction extends Construct {
  readonly lambdaFunction: NodejsFunction;
  readonly alias: Alias;
  readonly logGroup: LogGroup;
  readonly role: Role;
  readonly errorsAlarm?: Alarm;
  readonly throttlesAlarm?: Alarm;

  constructor(scope: Construct, id: string, props: QmathMonitoredFunctionProps) {
    super(scope, id);
    assertEnv(props.env);
    assertModule(props.module);
    assertSegment(props.name, 'function name');
    if (!RUNBOOK_ID.test(props.runbookId)) {
      throw new Error(`Invalid runbookId "${props.runbookId}"; expected RB-nn or PB-nn (ADR-0040)`);
    }
    const functionName = resourceName(props.env, props.module, props.name);
    if (functionName.length > MAX_FUNCTION_NAME_LENGTH) {
      throw new Error(`Function name "${functionName}" exceeds ${MAX_FUNCTION_NAME_LENGTH} characters`);
    }
    if (props.reservedConcurrentExecutions !== undefined && props.reservedConcurrentExecutions < 1) {
      throw new Error('reservedConcurrentExecutions must be at least 1; omit it to leave the function uncapped');
    }

    if (props.xray === true && !xrayAllowed(props.module, props.name)) {
      throw new Error(
        `X-Ray is allowed only on tutor, exams, notifications and billing-webhook (ADR-0022); not on ${props.module}-${props.name}`,
      );
    }

    this.logGroup = new LogGroup(this, 'LogGroup', {
      logGroupName: `/aws/lambda/${functionName}`,
      retention: props.logRetention ?? defaultLogRetention(props.env, props.module, props.name),
      removalPolicy: props.logRemovalPolicy ?? RemovalPolicy.DESTROY,
      ...(props.logEncryptionKey ? { encryptionKey: props.logEncryptionKey } : {}),
    });

    this.role = new Role(this, 'Role', { assumedBy: new ServicePrincipal('lambda.amazonaws.com') });
    this.logGroup.grantWrite(this.role);

    const xray = props.xray === true;
    this.lambdaFunction = new NodejsFunction(this, 'Function', {
      functionName,
      entry: props.entry,
      handler: props.handler ?? 'handler',
      ...(props.description ? { description: props.description } : {}),
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      memorySize: props.memorySize ?? 256,
      timeout: props.timeout ?? Duration.seconds(10),
      role: this.role,
      logGroup: this.logGroup,
      loggingFormat: LoggingFormat.JSON,
      ...(xray ? { tracing: Tracing.ACTIVE } : {}),
      ...(props.reservedConcurrentExecutions !== undefined
        ? { reservedConcurrentExecutions: props.reservedConcurrentExecutions }
        : {}),
      ...(props.codeSigningConfig ? { codeSigningConfig: props.codeSigningConfig } : {}),
      ...(props.depsLockFilePath ? { depsLockFilePath: props.depsLockFilePath } : {}),
      ...(props.projectRoot ? { projectRoot: props.projectRoot } : {}),
      environment: {
        POWERTOOLS_SERVICE_NAME: props.module,
        POWERTOOLS_METRICS_NAMESPACE: METRICS_NAMESPACE,
        POWERTOOLS_LOG_LEVEL: 'INFO',
        POWERTOOLS_LOGGER_SAMPLE_RATE: '0.01',
        NODE_OPTIONS: '--enable-source-maps',
        ...props.environment,
      },
      bundling: {
        format: OutputFormat.ESM,
        target: 'node24',
        minify: true,
        sourceMap: true,
        mainFields: ['module', 'main'],
        banner: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
        ...props.bundling,
      },
    });

    this.alias = new Alias(this, 'Alias', {
      aliasName: LIVE_ALIAS_NAME,
      // exactOptionalPropertyTypes rejects aws-cdk-lib's Version (role?: IRole) for IVersion (role: IRole)
      version: this.lambdaFunction.currentVersion as IVersion,
    });

    Tags.of(this).add(TAG_MODULE, props.module);

    QmathModuleAlarms.of(this, props.env, props.module, props.runbookId).register(this.alias, functionName);

    if (props.functionAlarms === true) {
      this.errorsAlarm = this.createAlarm('Errors', this.alias.metricErrors({ period: Duration.minutes(5) }), functionName, props.runbookId);
      this.throttlesAlarm = this.createAlarm('Throttles', this.alias.metricThrottles({ period: Duration.minutes(5) }), functionName, props.runbookId);
    }

    this.suppressNag(xray);
  }

  private createAlarm(kind: 'Errors' | 'Throttles', metric: Alarm['metric'], functionName: string, runbookId: string): Alarm {
    return new Alarm(this, `${kind}Alarm`, {
      alarmName: `${functionName}-${kind.toLowerCase()}`,
      alarmDescription: `${kind} on ${functionName}:${LIVE_ALIAS_NAME}. Runbook: ${runbookId}`,
      metric,
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
  }

  private suppressNag(xray: boolean): void {
    NagSuppressions.addResourceSuppressions(this.lambdaFunction, [
      {
        id: 'AwsSolutions-L1',
        reason: 'nodejs24.x is the standardised runtime and is pinned by cfn-guard; the installed cdk-nag rule list lags behind it (ADR-0040 "Maintenance plan": standardise on nodejs24.x, cfn-guard pins the allowed runtimes; README §14.3).',
      },
      {
        id: 'Serverless-LambdaLatestVersion',
        reason: 'nodejs24.x is the standardised runtime and is pinned by cfn-guard; the installed cdk-nag rule list lags behind it (ADR-0040 "Maintenance plan": standardise on nodejs24.x, cfn-guard pins the allowed runtimes; README §14.3).',
      },
      {
        id: 'Serverless-LambdaDLQ',
        reason:
          'Failures are handled by the invoker: HTTP APIs return errors, SQS and stream event sources carry their own DLQ or on-failure destination, and EventBridge targets use the rule DLQ (events.md §2, ADR-0033).',
      },
    ]);
    NagSuppressions.addResourceSuppressions(
      this.role,
      [
        {
          id: 'AwsSolutions-IAM5',
          reason:
            'Log stream names are generated at run time, so the policy is limited to this function\'s own log group (":*" suffix only). One role per function (README §11.1, ADR-0022).',
          appliesTo: [{ regex: '/^Resource::<.*LogGroup.*\\.Arn>:\\*$/' }],
        },
        ...(xray
          ? [
              {
                id: 'AwsSolutions-IAM5',
                reason:
                  'xray:PutTraceSegments and PutTelemetryRecords do not support resource-level permissions. X-Ray is on only for tutor, exams, billing webhook and notifications (ADR-0022).',
                appliesTo: ['Resource::*'],
              },
            ]
          : []),
      ],
      true,
    );
  }
}
