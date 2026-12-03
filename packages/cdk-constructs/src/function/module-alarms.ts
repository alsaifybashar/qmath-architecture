import { Aspects, Duration, type IAspect, Stack } from 'aws-cdk-lib';
import { Alarm, ComparisonOperator, MathExpression, type IMetric, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import type { Alias } from 'aws-cdk-lib/aws-lambda';
import { Construct, type IConstruct } from 'constructs';
import { assertEnv, assertModule, type EnvName, type QmathModule } from './naming.js';

/** CloudWatch allows at most 10 metrics in one metric-math alarm. */
export const MAX_METRICS_PER_ALARM = 10;
export const RUNBOOK_ID = /^(RB|PB)-\d{2}$/;

/**
 * The module-level Errors and Throttles alarms (ADR-0030: alarms per module, not per function;
 * README §14.2 puts them on QmathMonitoredFunction). Exactly one singleton per stack, environment
 * and module: every function of that module registers its `live` alias, and one Errors alarm and
 * one Throttles alarm sum over all registered aliases.
 *
 * The alarms are created while the stack is synthesised, once every function of the module has
 * registered, because a metric-math alarm cannot gain metrics after construction. Use
 * {@link QmathModuleAlarms.errorsAlarms} and {@link QmathModuleAlarms.throttlesAlarms} only after
 * synthesis, or attach alarm actions with an Aspect.
 */
export class QmathModuleAlarms extends Construct {
  static of(scope: Construct, env: EnvName, module: QmathModule, runbookId: string): QmathModuleAlarms {
    assertEnv(env);
    assertModule(module);
    if (!RUNBOOK_ID.test(runbookId)) {
      throw new Error(`Invalid runbookId "${runbookId}"; expected RB-nn or PB-nn (ADR-0040)`);
    }
    const stack = Stack.of(scope);
    const id = `ModuleAlarms-${env}-${module}`;
    const existing = stack.node.tryFindChild(id);
    if (existing instanceof QmathModuleAlarms) {
      if (existing.runbookId !== runbookId) {
        throw new Error(
          `Module ${module} already uses runbook ${existing.runbookId} for its alarms; got ${runbookId}. All functions of a module share one runbook link.`,
        );
      }
      return existing;
    }
    return new QmathModuleAlarms(stack, id, env, module, runbookId);
  }

  readonly runbookId: string;
  private readonly aliases: { readonly alias: Alias; readonly functionName: string }[] = [];
  private readonly errors: Alarm[] = [];
  private readonly throttles: Alarm[] = [];
  private created = false;

  private constructor(scope: Construct, id: string, private readonly env: EnvName, private readonly module: QmathModule, runbookId: string) {
    super(scope, id);
    this.runbookId = runbookId;
    const aspect: IAspect = {
      visit: (node: IConstruct) => {
        if (node === this) this.createAlarms();
      },
    };
    Aspects.of(this).add(aspect);
  }

  register(alias: Alias, functionName: string): void {
    if (this.created) throw new Error(`Module alarms for ${this.module} were already created; register functions before synthesis`);
    this.aliases.push({ alias, functionName });
  }

  get errorsAlarms(): readonly Alarm[] {
    return this.errors;
  }

  get throttlesAlarms(): readonly Alarm[] {
    return this.throttles;
  }

  private createAlarms(): void {
    if (this.created) return;
    this.created = true;
    const period = Duration.minutes(5);
    const chunks: (typeof this.aliases)[] = [];
    for (let i = 0; i < this.aliases.length; i += MAX_METRICS_PER_ALARM) {
      chunks.push(this.aliases.slice(i, i + MAX_METRICS_PER_ALARM));
    }
    chunks.forEach((chunk, index) => {
      const suffix = index === 0 ? '' : `-${index + 1}`;
      this.errors.push(
        this.alarm('Errors', 'errors', suffix, chunk.map((c) => c.alias.metricErrors({ period }))),
      );
      this.throttles.push(
        this.alarm('Throttles', 'throttles', suffix, chunk.map((c) => c.alias.metricThrottles({ period }))),
      );
    });
  }

  private alarm(kind: 'Errors' | 'Throttles', slug: string, suffix: string, metrics: IMetric[]): Alarm {
    const usingMetrics = Object.fromEntries(metrics.map((m, i) => [`m${i}`, m]));
    const expression = new MathExpression({
      expression: 'SUM(METRICS())',
      usingMetrics,
      period: Duration.minutes(5),
      label: `${kind} ${this.module}`,
    });
    return new Alarm(this, `${kind}Alarm${suffix}`, {
      alarmName: `qmath-${this.env}-${this.module}-${slug}${suffix}`,
      alarmDescription: `${kind} summed over the live alias of every ${this.module} function. Runbook: ${this.runbookId}`,
      metric: expression,
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
  }
}
