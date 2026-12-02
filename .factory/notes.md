# FND-02 notes

- Module alarms: `QmathMonitoredFunction` registers its `live` alias with a per-stack singleton `QmathModuleAlarms.of(stack, env, module, runbookId)`. It creates one `qmath-{env}-{module}-errors` and one `-throttles` alarm (SUM(METRICS()) over the aliases), at synth time via an Aspect, because a metric-math alarm cannot gain metrics later. More than 10 functions in a module adds `-2` alarms (CloudWatch's 10-metric limit). `functionAlarms` stays as an opt-in per-function extra.
- `runbookId` (RB-nn / PB-nn, ADR-0040) is now required and appears in every alarm description. All functions of one module must pass the same value.
- Runtime is `nodejs24.x` on purpose: ADR-0040 (Accepted, "Maintenance plan") standardises on it and supersedes the task text's Node 22.
- X-Ray is rejected unless tutor, exams, notifications or billing-webhook (ADR-0022). The pseudonym table fails synth if it has a GSI, LSI or stream.
- Out-of-scope file touched: `pnpm-lock.yaml` (required to add the new package's dependencies).
- Gates run with `pnpm turbo run lint typecheck test --filter=@qmath/cdk-constructs --force`: 58 tests passed (2 files), including both snapshot tests.
