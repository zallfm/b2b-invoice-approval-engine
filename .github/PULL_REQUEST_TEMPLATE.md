## Summary

<!-- Describe what this pull request changes and why. -->

## Related issue

Closes #

## Change type

- [ ] Bug fix
- [ ] Feature (aligned with PRD v2.0 / v3.0)
- [ ] Clean Architecture or UI refactor
- [ ] Documentation or OpenAPI update

## Verification checklist

- [ ] `src/domain/` has zero imports outside `src/domain/` and `src/application/` has zero framework, database, or Node imports (`tests/unit/architecture.test.ts`)
- [ ] All monetary calculations use integer `BIGINT` cents and integer basis points (`bps`)
- [ ] Database changes preserve `FORCE ROW LEVEL SECURITY` (`invoice_app`) and append-only `audit_logs` (`ERRCODE 42501`)
- [ ] `./docs/02-system-analysis/openapi.yaml` matches any HTTP route or schema changes
- [ ] `npm run typecheck && npm run build && npm test` passes locally with zero skipped tests
- [ ] `docker compose up --build` starts cleanly and `/health` returns `200`
