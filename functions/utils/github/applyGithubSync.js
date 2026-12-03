import { getDatabase } from '../databaseAdapter.js';
import { addFileToIndex, removeFileFromIndex } from '../indexManager.js';
import {
    buildMetadata,
    fileIdForRepoPath,
    fitKvMetadata,
    githubSyncConfig,
    isOwnedGithubRecord,
} from './githubSync.js';

const HEAD_KEY = 'manage@githubSync@head';

export function isKvWriteLimit(error) {
    const message = String(error && error.message ? error.message : error);
    return message.includes('limit exceeded');
}

export async function applyGithubChanges(env, changes, commitSha) {
    const db = getDatabase(env);
    const config = githubSyncConfig(env);
    const context = { env };
    const result = { upserted: 0, removed: 0, skipped: 0 };

    for (const change of changes) {
        try {
            if (change.action === 'remove') {
                const removed = await removeOwnedFile(db, context, config, change.repoPath);
                if (removed) result.removed++;
                else result.skipped++;
            } else {
                const wrote = await upsertFile(db, context, config, change, commitSha);
                if (wrote) result.upserted++;
                else result.skipped++;
            }
        } catch (error) {
            if (isKvWriteLimit(error)) {
                return { ...result, error: 'KV put() limit exceeded for the day.' };
            }
            throw error;
        }
    }

    if (commitSha) {
        try {
            await db.put(HEAD_KEY, commitSha);
        } catch (error) {
            if (!isKvWriteLimit(error)) throw error;
            result.headError = 'KV put() limit exceeded for the day.';
        }
    }

    return result;
}

async function upsertFile(db, context, config, change, commitSha) {
    const fileId = fileIdForRepoPath(change.repoPath);
    const existing = await db.getWithMetadata(fileId);
    const metadata = existing && existing.metadata ? existing.metadata : null;
    if (metadata && metadata.Channel && metadata.Channel !== 'External') return false;

    const next = fitKvMetadata(buildMetadata(config, change, commitSha, metadata));
    await db.put(fileId, existing && existing.value ? existing.value : '', { metadata: next });
    await addFileToIndex(context, fileId, next);
    return true;
}

async function removeOwnedFile(db, context, config, repoPath) {
    const fileId = fileIdForRepoPath(repoPath);
    const existing = await db.getWithMetadata(fileId);
    if (!existing || !existing.metadata) return false;
    if (!isOwnedGithubRecord(existing.metadata, config, repoPath)) return false;
    await db.delete(fileId);
    await removeFileFromIndex(context, fileId);
    return true;
}
