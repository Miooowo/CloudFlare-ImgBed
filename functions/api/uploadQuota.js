// @ts-check
/**
 * 当前访问者上传额度与冷却状态查询 API
 * GET /api/uploadQuota
 */

import { getDatabase } from '../utils/databaseAdapter.js';
import { fetchSecurityConfig } from '../utils/sysConfig.js';
import {
    normalizeUsername,
    readUserRegistry,
    resolveUploadActorFromRequest,
    toPublicUserInfo,
} from '../utils/auth/userSpace.js';
import { extractClientIp, getUploadQuotaStatus } from '../utils/auth/uploadQuota.js';

/**
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function onRequestGet(context) {
    const { request, env } = context;

    let db;
    try {
        db = getDatabase(env);
    } catch {
        return new Response(JSON.stringify({ error: 'Database unavailable' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
    }

    const securityConfig = await fetchSecurityConfig(env);
    const registry = await readUserRegistry(db);
    const actor = await resolveUploadActorFromRequest({ db, request, securityConfig, registry });
    const userRecord = actor.username
        ? registry.users[normalizeUsername(actor.username) || ''] || null
        : null;
    const uploadIp = extractClientIp(request);

    const quota = await getUploadQuotaStatus({ db, actor, userRecord, uploadIp });
    /** @type {any} */
    const body = { ...quota };
    if (userRecord && userRecord.enabled !== false) {
        body.user = toPublicUserInfo(userRecord);
    }

    return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'private, no-store, max-age=0',
        },
    });
}
