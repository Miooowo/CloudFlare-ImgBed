# Backend & overlay regression tests

## Commands

```sh
npm test                    # Runs Mocha suites + browseView.test.js + githubSync.test.js
npm test -- test/auth.test.js
npm run check:guardrails    # Schema, edge-runtime, route, and security-contract checks
npm run check               # lint + typecheck + test + test:registry + test:server
```

`npm test` and `npm run test:registry` require no running server or cloud credentials. `scripts/run-tests.mjs` runs `browseView.test.js` and `githubSync.test.js` directly with `node` because they use top-level `await`.

## Test suite inventory

`test/guardrails.test.js` verifies every `test/*.test.js` file is listed here and free of hardcoded credentials.

| Suite | Scope |
| --- | --- |
| [accountPolicy.test.js](accountPolicy.test.js) | Username policy (3–16 chars, `_ . -`, no leading `-`/`.`, no trailing `.`/`..`), password policy (8–128 chars, letter+digit, no username), 6-password history rotation, `/api/user/password` session revocation |
| [ai.test.js](ai.test.js), [aiUpload.test.js](aiUpload.test.js) | AI manual/automatic tagging, byte limits, abort propagation, stale-result isolation |
| [auth.test.js](auth.test.js) | PBKDF2/SHA-256/plaintext compatibility, admin/user scope separation, tokens, sessions, manage middleware |
| [browseView.test.js](browseView.test.js) | Public gallery overlay helpers (`frontend-dist/js/browse-view.js`) |
| [buildInfo.test.js](buildInfo.test.js) | Build identity, SemVer/manifest validation, frontend digest |
| [database.test.js](database.test.js) | `D1Database` adapter pagination over SQLite shim |
| [dedupScan.test.js](dedupScan.test.js) | Read-only duplicate scan, stream limits, deadlines, corrupt/missing index handling |
| [delete.test.js](delete.test.js) | Single/batch/folder deletion, KV expiry marker cleanup, partial failure preservation |
| [dataSafety.test.js](dataSafety.test.js) | Move/WebDAV/HuggingFace overwrite guards, username reuse with leftover files, dedup delete refusing user files |
| [dupFilter.test.js](dupFilter.test.js) | Duplicate grouping and selection; user folders always excluded |
| [expiry.test.js](expiry.test.js) | Expiry config, caching/ETag, SQLite/KV cleanup, deferred retries, backups |
| [fileTypes.test.js](fileTypes.test.js) | Shared MIME normalization, extension inference, random-image vs strict classification |
| [githubSync.test.js](githubSync.test.js) | GitHub image repository sync diffing and metadata mapping |
| [guardrails.test.js](guardrails.test.js) | Breaking-update manifest schema, edge imports, route exports, security contracts, test hygiene |
| [imageProcessing.test.js](imageProcessing.test.js) | Image transform parameter validation, fallback, output headers |
| [nsfwModerate.test.js](nsfwModerate.test.js) | Browser-side nsfwjs labelling and server moderation fallback |
| [oauth.test.js](oauth.test.js) | Discord/Google/GitHub OAuth provider status, signed state verification, redirect URL safety, username normalization, identity redaction |
| [read.test.js](read.test.js) | R2 GET/HEAD/Range, redirects, listing pagination/filters, random image compatibility |
| [runtime.test.js](runtime.test.js) | Runtime markers and fixed project response headers |
| [update.test.js](update.test.js) | Metadata edits, R2 rename/move, failure source preservation, index consistency |
| [upload.test.js](upload.test.js) | Upload permissions, IP blocking, R2/S3/WebDAV/Telegram/HuggingFace direct & chunked uploads |
| [uploadFormat.test.js](uploadFormat.test.js) | Whitelist/blacklist filename rules independent of MIME |
| [userGrowthAndQuota.test.js](userGrowthAndQuota.test.js) | Self-registration modes (open/invite_only/closed), admin seed code, anti-Sybil IP cap & same-IP checks, VIP0–VIP3 referral upgrades, guest/VIP/admin upload quota & cooldown |
| [userManagement.test.js](userManagement.test.js) | Admin user CRUD (KV & D1), session revocation, upload exclusive-folder 403 isolation, directoryTree filtering, `/api/user/*` ownership enforcement |
| [userSpaceView.test.js](userSpaceView.test.js) | Multi-user frontend overlay helpers (`frontend-dist/js/user-space.js`) |
| [workerConfig.test.js](workerConfig.test.js) | Worker TOML generator validation and escaping |

Helpers: [helpers/loadFunction.js](helpers/loadFunction.js), [helpers/database.js](helpers/database.js), [helpers/management.js](helpers/management.js), [helpers/context.js](helpers/context.js), [helpers/files.js](helpers/files.js).
Smoke & registry checks: `smoke/serverImports.mjs`, `smoke/workerEntry.mjs`, `smoke/serverHeaders.mjs`, `registry/*.test.mjs`.

## Testing craft rules

- Exercise real business code; inject doubles only at config, DB, storage, cache, and AI boundaries.
- Assert observable outputs (status codes, headers, response data, persisted records, file contents, indexes); on delete/update failures, assert original and unrelated data are preserved.
- Prefer regressions that fail before the fix and pass afterward; avoid testing only the new branch or mirroring implementation logic in assertions.
- Restore modified globals; use no live cloud services, external network calls, or arbitrary delays.
- Distinguish mocked tests, build checks, manual checks, and live-provider validation; call out unverified environments (live Cloudflare/Docker/storage channels and real browser UI flows are not covered by CI).
