// @ts-check
/**
 * 当前登录用户信息与 VIP/上传额度接口
 * GET /api/user/me
 */

import { getDatabase } from '../../utils/databaseAdapter.js';
import {
    ensureUserInviteCode,
    normalizeUsername,
    readUserRegistry,
    toPublicUserInfo,
    writeUserRegistry,
} from '../../utils/auth/userSpace.js';
import { extractClientIp, getUploadQuotaStatus } from '../../utils/auth/uploadQuota.js';

/**
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function onRequest(context) {
    if (context.request.method !== 'GET') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
            status: 405,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    const sessionUser = context.data?.user;
    const normalized = normalizeUsername(sessionUser?.username);
    if (!normalized) {
        return new Response(JSON.stringify({ error: 'User login required' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    const db = getDatabase(context.env);
    const registry = await readUserRegistry(db);
    const user = registry.users[normalized];
    if (!user || user.enabled === false) {
        return new Response(JSON.stringify({ error: 'User account is disabled or deleted' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    if (ensureUserInviteCode(registry, normalized).changed) {
        try {
            await writeUserRegistry(db, registry);
        } catch {
            // ignore best-effort invite code backfill failure
        }
    }

    const uploadQuota = await getUploadQuotaStatus({
        db,
        actor: { isAdmin: false, username: user.username, homeDir: user.homeDir },
        userRecord: user,
        uploadIp: extractClientIp(context.request),
    });

    return new Response(JSON.stringify({
        user: toPublicUserInfo(user),
        uploadQuota,
    }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
    });
}
