# FND-02 notes

- **ADR conflicts resolved toward the higher-numbered ADR / README.** The task text says Node 22, PITR "(prod)" and
  `qmath:backup=daily`. ADR-0040 standardises on `nodejs24.x`, ADR-0030 keeps PITR on in dev, and README §4.4/ADR-0039
  define `qmath:backup={A|B}`. The constructs follow the latter; `backupTier` is a required prop.
- **Per-function alarms are opt-in** (`functionAlarms`, default off): ADR-0030 and README §13 set alarms per module
  and account (≤ 60 alarm-metrics in prod). Module-level `ModuleErrors{module}`/p95 alarms belong to QmathModuleService (FND-03).
- **Package scaffolding outside my owned paths.** `packages/cdk-constructs` had no tsconfig, ESLint config or `src/index.ts`,
  and none are in FND-02's owned paths. Workarounds: the tsconfigs live in `src/function/` (`tsconfig.json`,
  `tsconfig.build.json`, covering all of `src/**`), lint uses `--config ../eslint-config/index.js`, and the package exposes
  the subpath exports `./function` and `./data` instead of `.`. A follow-up task should add `src/index.ts`, move the
  tsconfigs to the package root and hoist `src/function/naming.ts` (EnvName, QmathModule, `resourceName`) into `src/common/`.
- `infra/lib/common/naming.ts` is not importable (the `@qmath/infra` package has no exports), so `naming.ts` here
  duplicates the module list and `qmath-{env}-{module}-{name}` rule. Keep them in sync until they are shared.
- The Data stack must pass the CMK (`qmath-pii`, or `qmath-pseudo` for the pseudonym table) as `encryptionKey`,
  e.g. imported from the SSM parameter published by the `-Security` stack.
- Stack termination protection is a stack-level property and is not set by `QmathModuleData`.
