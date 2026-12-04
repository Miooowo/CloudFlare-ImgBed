import { getDatabase } from '../databaseAdapter.js';
import { batchAddFilesToIndex, mergeOperationsToIndex, readIndex } from '../indexManager.js';
import {
    buildMetadata,
    fileIdForRepoPath,
    fitKvMetadata,
    githubHeaders,
    githubSyncConfig,
    repoImagesMissingFromIndex,
} from './githubSync.js';

const HEAD_KEY = 'manage@githubSync@head';
const STATE_KEY = 'manage@githubSync@backfill';
const FRESH_MS = 15 * 60 * 1000;
const LOCK_MS = 3 * 60 * 1000;
const RATE_LIMIT_MS = 5 * 60 * 1000;
const INDEX_RETRY_MS = 60 * 1000;
const BATCH_SIZE = 100;

// 对照仓库文件树，把索引里缺少的图片补进 KV。
// push 和 compare 最多带 300 个文件，超过的部分不会出现在 webhook 里；
// 已经记过的 head 也不会再回头比较，所以缺的文件只能按整棵树补。
export async function backfillGithubImages(context, options = {}) {
    const { env } = context;
    const db = getDatabase(env);
    const config = githubSyncConfig(env);
    const now = Date.now();
    const state = await readState(db);
    const force = !!options.force;

    if (state.lockUntil > now && state.lockToken) {
        return { skipped: 'locked' };
    }
    if (!force && state.done && state.sha && now - (state.checkedAt || 0) < FRESH_MS) {
        return { skipped: 'fresh', sha: state.sha };
    }

    const lockToken = `${now}-${Math.random().toString(36).slice(2, 8)}`;
    await writeState(db, {
        ...state,
        done: false,
        lockUntil: now + LOCK_MS,
        lockToken,
    });

    try {
        let pass = 0;
        let upserted = 0;
        let sha = state.sha || '';
        while (pass < 3) {
            pass += 1;
            sha = await fetchBranchSha(config);
            if (!force && state.done && state.sha === sha && pass === 1) {
                await writeDone(db, lockToken, { sha, upserted: state.upserted || 0 });
                return { skipped: 'current', sha, upserted: 0 };
            }

            const treePaths = await fetchBlobPaths(config);
            const index = await readIndex(context, {
                directory: '',
                start: 0,
                count: -1,
                includeSubdirFiles: true,
            });
            if (!index.success || index.indexPending) {
                await writeState(db, {
                    sha: state.sha || '',
                    done: false,
                    checkedAt: 0,
                    lockUntil: Date.now() + INDEX_RETRY_MS,
                    lockToken: '',
                    upserted,
                });
                return { error: 'index', upserted };
            }

            const missing = repoImagesMissingFromIndex(
                treePaths,
                index.files.map(file => file.id),
                config.path
            );
            if (missing.length) {
                upserted += await writeMissing(env, context, config, missing, sha);
            }

            const latest = await fetchBranchSha(config);
            if (latest === sha) {
                await db.put(HEAD_KEY, sha);
                const finished = await writeDone(db, lockToken, { sha, upserted });
                if (!finished) return { skipped: 'restarted', sha, upserted };
                return { upserted, sha };
            }
        }
        await writeState(db, {
            sha,
            done: false,
            checkedAt: 0,
            lockUntil: 0,
            lockToken: '',
            upserted,
        });
        return { upserted, sha, pending: true };
    } catch (error) {
        const message = String(error && error.message ? error.message : error);
        const rateLimited = (error && error.code === 'rate') || message.includes('rate limit');
        const quota = message.includes('limit exceeded');
        const retryMs = quota ? 20 * 60 * 1000 : (rateLimited ? RATE_LIMIT_MS : INDEX_RETRY_MS);
        await writeState(db, {
            sha: state.sha || '',
            done: false,
            checkedAt: 0,
            lockUntil: Date.now() + retryMs,
            lockToken: '',
            upserted: 0,
            error: quota ? 'quota' : (rateLimited ? 'rate' : 'failed'),
        });
        return { error: quota ? 'quota' : (rateLimited ? 'rate' : 'failed') };
    }
}

export async function markGithubBackfillDirty(env) {
    const db = getDatabase(env);
    const state = await readState(db);
    await writeState(db, {
        sha: state.sha || '',
        done: false,
        checkedAt: 0,
        lockUntil: 0,
        lockToken: '',
        upserted: state.upserted || 0,
    });
}

async function writeMissing(env, context, config, missing, sha) {
    const db = getDatabase(env);
    let upserted = 0;
    let chunk = [];
    for (const repoPath of missing) {
        const fileId = fileIdForRepoPath(repoPath);
        const existing = await db.getWithMetadata(fileId);
        const metadata = existing && existing.metadata ? existing.metadata : null;
        if (metadata && metadata.Channel && metadata.Channel !== 'External') continue;
        const next = fitKvMetadata(buildMetadata(config, { repoPath, blobSha: '' }, sha, metadata));
        await db.put(fileId, existing && existing.value ? existing.value : '', { metadata: next });
        chunk.push({ fileId, metadata: next });
        upserted += 1;
        if (chunk.length >= BATCH_SIZE) {
            await flushChunk(context, chunk);
            chunk = [];
        }
    }
    if (chunk.length) await flushChunk(context, chunk);
    return upserted;
}

async function flushChunk(context, chunk) {
    const added = await batchAddFilesToIndex(context, chunk);
    if (!added.success) {
        throw new Error(added.error || 'batch add failed');
    }
    const merged = await mergeOperationsToIndex(context);
    if (!merged.success || merged.pending) {
        throw new Error(merged.error || 'index merge incomplete');
    }
}

async function fetchBranchSha(config) {
    const commit = await githubJson(`https://api.github.com/repos/${config.repo}/commits/${config.branch}`);
    if (!commit.sha) throw Object.assign(new Error('GitHub commit has no sha'), { code: 'github' });
    return commit.sha;
}

async function fetchBlobPaths(config) {
    const tree = await githubJson(`https://api.github.com/repos/${config.repo}/git/trees/${config.branch}?recursive=1`);
    if (tree.truncated) {
        throw Object.assign(new Error('GitHub tree truncated'), { code: 'github' });
    }
    return (tree.tree || []).filter(item => item.type === 'blob' && item.path).map(item => item.path);
}

async function githubJson(url) {
    const response = await fetch(url, { headers: githubHeaders() });
    if (response.status === 403 || response.status === 429) {
        throw Object.assign(new Error('GitHub rate limit'), { code: 'rate' });
    }
    if (!response.ok) {
        throw Object.assign(new Error(`GitHub request failed: ${response.status}`), { code: 'github' });
    }
    return response.json();
}

async function readState(db) {
    try {
        const raw = await db.get(STATE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

async function writeState(db, state) {
    await db.put(STATE_KEY, JSON.stringify(state));
}

async function writeDone(db, lockToken, { sha, upserted }) {
    const current = await readState(db);
    if (current.lockToken !== lockToken) return false;
    await writeState(db, {
        sha,
        done: true,
        checkedAt: Date.now(),
        lockUntil: 0,
        lockToken,
        upserted,
    });
    return true;
}
