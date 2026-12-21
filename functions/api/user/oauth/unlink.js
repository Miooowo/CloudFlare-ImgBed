// @ts-check
/**
 * 已登录用户解绑第三方登录账号
 * POST /api/user/oauth/unlink
 */
import { getDatabase } from '../../../utils/databaseAdapter.js';
import { SUPPORTED_OAUTH_PROVIDERS } from '../../../utils/auth/oauth.js';
import {
    listPublicOAuthProviders,
    normalizeUsername,
    readUserRegistry,
    toPublicUserInfo,
    writeUserRegistry,
} from '../../../utils/auth/userSpace.js';

/**
 * @param {any} payload
 * @param {number} [status=200]
 */
function jsonResponse(payload, status = 200) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
}

/** @param {any} context */
export async function onRequest(context) {
    if (context.request.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed. Use POST.' }, 405);
    }

    const sessionUser = context.data?.user;
    const username = normalizeUsername(sessionUser?.username);
    if (!username) {
        return jsonResponse({ error: 'User login required' }, 401);
    }

    let body;
    try {
        body = await context.request.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const provider = String(body?.provider || '').trim().toLowerCase();
    if (!SUPPORTED_OAUTH_PROVIDERS.includes(/** @type {any} */ (provider))) {
        return jsonResponse({ error: '不支持的第三方平台' }, 400);
    }

    const db = getDatabase(context.env);
    const registry = await readUserRegistry(db);
    const user = registry.users[username];
    if (!user || user.enabled === false) {
        return jsonResponse({ error: '账号不存在或已被禁用' }, 401);
    }

    if (!user.oauth || !user.oauth[provider]) {
        return jsonResponse({ error: '尚未绑定该平台账号' }, 400);
    }

    const remainingProviders = listPublicOAuthProviders(user).filter(p => p.provider !== provider);
    if (!user.passwordHash && remainingProviders.length === 0) {
        return jsonResponse({ error: '请先设置登录密码或绑定其他平台账号后再解绑，以免无法登录' }, 400);
    }

    delete user.oauth[provider];
    user.updatedAt = Date.now();
    registry.users[username] = user;
    await writeUserRegistry(db, registry);

    return jsonResponse({
        success: true,
        user: toPublicUserInfo(user),
    });
}
