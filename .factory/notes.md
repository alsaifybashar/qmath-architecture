# FND-01 notes

- `infra/tsconfig.json`, `infra/vitest.config.ts` and `infra/eslint.config.js` are outside FND-01's owned paths. The package works without them: tsx runs the app, vitest uses defaults, and `typecheck`/`build` use `infra/config/tsconfig.json`, `lint` passes the shared config explicitly. A later task that owns `infra/` root files could move the tsconfig to `infra/tsconfig.json`.
- An app with no stacks makes `cdk synth` exit 1 ("This app contains no stacks"), so each env Stage holds a `Config` stack with one SSM parameter `/qmath/{env}/platform/environment`. Later foundation stacks can replace it once they exist.
- cdk-nag is pinned to ^2 because 3.x is a policy-validation plugin, not an Aspect.
- `infra/guard/tests/semgrep/rules.ts` has `any` types that fail the shared ESLint config, so `lint` only covers `bin`, `config` and `lib`.
- `QmathStage` stack ids are `Qmath-{env}-{Stack}` (the Stage id is the prefix). Edge stacks in us-east-1 should use `edgeEnvironment(config)`.
