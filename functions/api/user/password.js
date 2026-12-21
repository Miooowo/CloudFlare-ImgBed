// @ts-check
/**
 * 已登录用户自助修改密码 API
 * POST /api/user/password（受 /api/user/_middleware.js 保护）
 * 校验当前密码、新密码复杂度、不得包含用户名及不得重复最近 6 个密码
 */

import { getDatabase } from '../../utils/databaseAdapter.js';
import { hashPassword, verifyPassword } from '../../utils/auth/passwordHash.js';
import { createSession, destroySessionsForUsername } from '../../utils/auth/sessionManager.js';
import {
    appendPasswordHistory,
    isPasswordReused,
    normalizeUsername,
    PASSWORD_HISTORY_LIMIT,
    readUserRegistry,
    validatePasswordPolicy,
    writeUserRegistry,
} from '../../utils/auth/userSpace.js';

/**
 * @param {any} payload
 * @param {number} [status=200]
 * @param {Record<string, string>} [extraHeaders={}]
 * @returns {Response}
 */
function jsonResponse(payload, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            ...extraHeaders,
        },
    });
}

/**
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function onRequest(context) {
    const { request, env } = context;

    if (request.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed. Use POST.' }, 405);
    }

    const sessionUser = context.data?.user;
    const username = normalizeUsername(sessionUser?.username);
    if (!username) {
        return jsonResponse({ error: 'User login required' }, 401);
    }

    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';

    const db = getDatabase(env);
    const registry = await readUserRegistry(db);
    const user = registry.users[username];
    if (!user || user.enabled === false) {
        return jsonResponse({ error: 'User account is disabled or deleted' }, 401);
    }

    if (user.passwordHash) {
        if (!currentPassword) {
            return jsonResponse({ error: '请输入当前密码' }, 400);
        }
        const matched = await verifyPassword(currentPassword, user.passwordHash);
        if (!matched) {
            return jsonResponse({ error: '当前密码错误' }, 401);
        }
    }

    const policyCheck = validatePasswordPolicy(newPassword, user.username);
    if (!policyCheck.ok) {
        return jsonResponse({ error: policyCheck.error }, 400);
    }

    if (await isPasswordReused(newPassword, user, verifyPassword)) {
        return jsonResponse({ error: `新密码不能与最近使用过的 ${PASSWORD_HISTORY_LIMIT} 个密码相同` }, 400);
    }

    const newHash = await hashPassword(newPassword);
    user.passwordHistory = appendPasswordHistory(user, newHash);
    user.passwordHash = newHash;
    user.updatedAt = Date.now();
    registry.users[username] = user;
    await writeUserRegistry(db, registry);

    // 吊销所有旧会话，并为当前设备签发新会话
    await destroySessionsForUsername(env, username);
    try {
        const { cookie } = await createSession(env, 'user', user.username, { homeDir: user.homeDir });
        return jsonResponse({
            success: true,
            message: '密码修改成功',
        }, 200, { 'Set-Cookie': cookie });
    } catch (error) {
        console.error('Password changed but failed to rotate session:', error);
        return jsonResponse({
            success: true,
            message: '密码已修改，请重新登录',
        }, 200);
    }
}
