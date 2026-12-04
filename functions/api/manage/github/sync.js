import { getDatabase } from '../../../utils/databaseAdapter.js';
import { applyGithubChanges } from '../../../utils/github/applyGithubSync.js';
import { backfillGithubImages } from '../../../utils/github/backfillGithub.js';
import {
    changesFromCompare,
    githubHeaders,
    githubSyncConfig,
    GITHUB_DIFF_FILE_CAP,
} from '../../../utils/github/githubSync.js';

const HEAD_KEY = 'manage@githubSync@head';

// 补同步：从上次处理的提交追到分支最新提交。GitHub 推送本身由 webhook 处理。
export async function onRequestPost(context) {
    const { env } = context;
    const config = githubSyncConfig(env);
    const db = getDatabase(env);

    let latestResponse;
    try {
        latestResponse = await fetch(`https://api.github.com/repos/${config.repo}/commits/${config.branch}`, {
            headers: githubHeaders(),
        });
    } catch (error) {
        console.error('GitHub commit lookup failed:', error);
        return json({ error: 'GitHub commit lookup failed' }, 502);
    }
    if (!latestResponse.ok) return json({ error: 'GitHub commit lookup failed' }, 502);

    const latest = await latestResponse.json();
    const after = latest.sha;
    const head = await db.get(HEAD_KEY);
    if (!head) {
        try {
            await db.put(HEAD_KEY, after);
        } catch (error) {
            const message = String(error && error.message ? error.message : error);
            if (message.includes('limit exceeded')) {
                return json({ error: 'KV put() limit exceeded for the day.' }, 429);
            }
            throw error;
        }
        const filled = await backfillGithubImages(context, { force: true });
        return json({ ok: !filled.error, head: after, ...filled }, filled.error === 'quota' ? 429 : (filled.error ? 502 : 200));
    }
    if (head === after) {
        const filled = await backfillGithubImages(context, { force: true });
        return json({ ok: !filled.error, head, ...filled }, filled.error === 'quota' ? 429 : (filled.error ? 502 : 200));
    }

    const compareResponse = await fetch(`https://api.github.com/repos/${config.repo}/compare/${head}...${after}`, {
        headers: githubHeaders(),
    });
    if (!compareResponse.ok) return json({ error: 'GitHub compare failed' }, 502);
    const compare = await compareResponse.json();
    const changes = changesFromCompare(compare.files, config);
    const result = await applyGithubChanges(env, changes, after);
    if (result.error) return json({ ok: false, head: after, ...result }, 429);
    if ((compare.files || []).length >= GITHUB_DIFF_FILE_CAP) {
        const filled = await backfillGithubImages(context, { force: true });
        return json({
            ok: !filled.error,
            head: after,
            upserted: (result.upserted || 0) + (filled.upserted || 0),
            removed: result.removed || 0,
            skipped: result.skipped || 0,
        }, filled.error === 'quota' ? 429 : (filled.error ? 502 : 200));
    }
    return json({ ok: true, head: after, ...result });
}

function json(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}
