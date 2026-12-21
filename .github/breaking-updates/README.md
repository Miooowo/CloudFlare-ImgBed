# Breaking update guard / 破坏性更新保护机制

`.github/breaking-updates/breaking-updates.json` pauses scheduled upstream sync until a fork confirms an incompatible update. Schema validation (fields, `id` charset, empty-or-40-hex `introducedCommit`, bilingual text) is enforced by `npm run check:guardrails` (`test/guardrails.test.js`).

## Rollout sequence / 发布顺序

1. **Before merging / 合并前**：Add an `enabled: true` entry with `introducedCommit: ""` (fail-safe release barrier blocking all forks until finalized).
2. **Announce / 发布公告**：Publish release notes and migration guide.
3. **Merge / 合并更新**：Merge the incompatible change.
4. **Finalize SHA / 填入提交**：Replace `introducedCommit` with the full 40-character lowercase SHA of the first incompatible commit.
5. **Retain / 长期保留**：Keep historical entries enabled so long-offline forks stay protected; disable only when crossing that boundary is safe again.

## Fork operator semantics / Fork 处理规则

- Existing forks may need one manual **Sync fork** click before the guard workflow activates.
- Users apply a protected update by manually running **Upstream Sync** and checking the confirmation box.
- Closing the notification issue manually is **not** consent; the workflow reopens it while the update remains unapplied.
- If GitHub Issues are disabled on a fork, sync still pauses safely and logs a warning in the workflow summary.
