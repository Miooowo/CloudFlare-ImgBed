# Contributing to Miooowo/CloudFlare-ImgBed

This is a standalone fork deployed directly from `main`, including frontend overlay scripts under `frontend-dist/js/`.

## Automated checks (enforced in CI)

Run before merging:

```sh
npm run check
npx --no-install wrangler pages functions build functions --outdir data/ci-pages-build
rm -rf data/ci-pages-build
```

`npm run check` programmatically enforces:
- `npm run lint`: ESLint bug checks and ban on Node-only imports inside `functions/` (edge portability).
- `npm run typecheck`: `tsc -p jsconfig.json` on all `// @ts-check` modules.
- `npm test`: Mocha suites plus standalone Node scripts (`browseView.test.js`, `githubSync.test.js`).
- `npm run test:registry` & `npm run test:server`: Registry packaging and real Worker/Node server smoke checks.
- `test/guardrails.test.js`: breaking-update manifest schema, route exports, `serverImports.mjs` registration, `assertUserOwnsPath` / `checkExclusiveFolderUploadAccess` coverage, frontend overlay wiring, and test hygiene.

## Non-codeable design & compatibility rules

- Reuse existing utilities, auth core, and database adapters before adding new implementations.
- Keep generic utilities separate from business policies (e.g., shared MIME normalization does not replace upload-channel allowlists, signature checks, or AI/image-processing capability limits).
- When changing a shared path, check other callers using the same logic and verify previously valid inputs, failure paths, and edge cases.
- Preserve admin/user separation, token permissions, session expiry, unconfigured-auth behavior, and historical records missing newer fields.
- Never silently migrate or overwrite existing data; discuss scope, trigger, failure handling, and recovery path first.
- Keep changes focused and use clear commit prefixes (`fix:`, `feat:`, `docs:`, `test:`, `ci:`, `refactor:`).

For test structure and testing craft rules, see [test/README.md](test/README.md).
