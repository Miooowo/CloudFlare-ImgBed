import { applyGithubChanges } from '../../utils/github/applyGithubSync.js';
import { backfillGithubImages, markGithubBackfillDirty } from '../../utils/github/backfillGithub.js';
import {
    changesFromCompare,
    changesFromPush,
    githubHeaders,
    githubSyncConfig,
    listedFilesMayBeTruncated,
    verifyGithubSignature,
} from '../../utils/github/githubSync.js';

export async function onRequestPost(context) {
    const { request, env } = context;
    const config = githubSyncConfig(env);
    if (!config.webhookSecret) {
        return json({ error: 'GitHub webhook secret is not configured' }, 503);
    }

    const body = await request.text();
    const valid = await verifyGithubSignature(
        config.webhookSecret,
        body,
        request.headers.get('X-Hub-Signature-256')
    );
    if (!valid) {
        return json({ error: 'Invalid signature' }, 401);
    }

    const event = request.headers.get('X-GitHub-Event');
    if (event === 'ping') return json({ ok: true });
    if (event !== 'push') return json({ ok: true, ignored: event || 'unknown' });

    let payload;
    try {
        payload = JSON.parse(body);
    } catch {
        return json({ error: 'Invalid JSON' }, 400);
    }

    if (payload.repository?.full_name !== config.repo) {
        return json({ ok: true, ignored: 'repository' });
    }
    if (payload.ref !== `refs/heads/${config.branch}`) {
        return json({ ok: true, ignored: 'branch' });
    }
    if (!payload.before || /^0+$/.test(payload.before) || !payload.after) {
        return json({ ok: true, ignored: 'unusable push range' });
    }

    let compareFiles = null;
    let changes = changesFromPush(payload, config);
    if (!changes) {
        const compareUrl = `https://api.github.com/repos/${config.repo}/compare/${payload.before}...${payload.after}`;
        let compareResponse;
        try {
            compareResponse = await fetch(compareUrl, { headers: githubHeaders() });
        } catch (error) {
            console.error('GitHub compare request failed:', error);
            await scheduleTreeBackfill(context);
            return json({ error: 'GitHub compare failed' }, 502);
        }
        if (compareResponse.status === 404) {
            return json({ ok: true, ignored: 'compare' });
        }
        if (!compareResponse.ok) {
            console.error('GitHub compare returned', compareResponse.status);
            await scheduleTreeBackfill(context);
            return json({ error: 'GitHub compare failed' }, 502);
        }
        const compare = await compareResponse.json();
        compareFiles = compare.files;
        changes = changesFromCompare(compareFiles, config);
    }
    const truncated = listedFilesMayBeTruncated(payload, compareFiles);
    try {
        const result = await applyGithubChanges(env, changes, payload.after);
        if (truncated) await scheduleTreeBackfill(context);
        return json({ ok: !result.error, ...result }, result.error ? 429 : 200);
    } catch (error) {
        console.error('GitHub sync failed:', error);
        return json({ error: 'GitHub sync failed' }, 500);
    }
}

async function scheduleTreeBackfill(context) {
    try {
        await markGithubBackfillDirty(context.env);
    } catch (error) {
        console.error('Failed to mark GitHub backfill dirty:', error);
    }
    const run = backfillGithubImages(context, { force: true });
    if (context.waitUntil) context.waitUntil(run);
    else await run;
}

function json(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}
