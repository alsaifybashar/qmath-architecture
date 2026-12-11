
## PLT-09 (deploy workflow)
- `docs/operations/platform-setup.md` §3 lists only the `dev` environment names. It also needs the `prod` environment, the repository variables `DEPLOY_FREEZE`, `PROD_DEPLOY_ENABLED`, `VERCEL_DEV_TARGET`, `SMOKE_WEB_PATHS`, `SMOKE_ADMIN_PATHS`, the secret `VERCEL_AUTOMATION_BYPASS_SECRET` and the prod variables `PROD_WEB_URL`, `PROD_ADMIN_URL`, and the Vercel setting "Auto-assign Custom Production Domains" off. The full list is in the runbook "Configuration" table; link to it.
- `docs/operations/runbooks/README.md` RB-03 is still the short inline entry. Replace it with a pointer to `rb-03-deploy-rollback.md`.
- Module health routes (`/api/<module>/v1/health`) do not exist yet. The smoke checks default to `/en` (web) and `/` (admin); add health paths through `SMOKE_WEB_PATHS` or a follow-up edit of deploy.yml when they ship.
- The "destructive-migration" check runs in the deploy workflow only; ci.yml's PR check for the label and the second CODEOWNER approval (CODEOWNERS) are outside PLT-09's paths.
