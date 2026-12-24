// @ts-check
/**
 * 管理员用户管理 API（受 /api/manage/_middleware.js 保护）
 * 支持查询、创建（自动建立专属文件夹）、更新（改密/启停立即吊销会话）、删除（默认保留已有文件）
 */

import { getDatabase } from '../../utils/databaseAdapter.js';
import { hashPassword, verifyPassword } from '../../utils/auth/passwordHash.js';
import { destroySessionsForUsername } from '../../utils/auth/sessionManager.js';
import {
    appendPasswordHistory,
    buildDefaultHomeDir,
    ensureUserInviteCode,
    generateInviteCode,
    hasFilesInDir,
    isPasswordReused,
    isPathInsideDir,
    normalizeRegistrySettings,
    normalizeUsername,
    PASSWORD_HISTORY_LIMIT,
    readUserRegistry,
    toPublicUserInfo,
    validateNewUsername,
    validatePasswordPolicy,
    writeUserRegistry,
} from '../../utils/auth/userSpace.js';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
};

/**
 * @param {any} payload
 * @param {number} [status=200]
 * @returns {Response}
 */
function jsonResponse(payload, status = 200) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: {
            'Content-Type': 'application/json',
            ...corsHeaders,
        },
    });
}

/**
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function onRequest(context) {
    const { request, env } = context;

    if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders });
    }

    let db;
    try {
        db = getDatabase(env);
    } catch {
        return jsonResponse({ error: 'Database unavailable' }, 503);
    }

    if (request.method === 'GET') {
        const registry = await readUserRegistry(db);
        let backfilled = false;
        for (const username of Object.keys(registry.users)) {
            if (ensureUserInviteCode(registry, username).changed) {
                backfilled = true;
            }
        }
        if (backfilled) {
            try {
                await writeUserRegistry(db, registry);
            } catch {
                // ignore best-effort backfill write error
            }
        }
        const users = Object.values(registry.users)
            .map(toPublicUserInfo)
            .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        return jsonResponse({ users, settings: registry.settings });
    }

    if (request.method === 'POST') {
        let body;
        try {
            body = await request.json();
        } catch {
            return jsonResponse({ error: 'Invalid JSON body' }, 400);
        }

        const usernameCheck = validateNewUsername(body?.username);
        if (!usernameCheck.ok) {
            return jsonResponse({ error: usernameCheck.error }, 400);
        }
        const username = usernameCheck.username;

        const password = typeof body?.password === 'string' ? body.password : '';
        const passwordCheck = validatePasswordPolicy(password, username);
        if (!passwordCheck.ok) {
            return jsonResponse({ error: passwordCheck.error }, 400);
        }

        const displayName = typeof body?.displayName === 'string' && body.displayName.trim()
            ? body.displayName.trim().slice(0, 64)
            : username;

        const homeDir = buildDefaultHomeDir(username);
        const registry = await readUserRegistry(db);

        if (registry.users[username]) {
            return jsonResponse({ error: 'Username already exists' }, 409);
        }

        const conflict = Object.values(registry.users).find(existing =>
            existing?.homeDir && (isPathInsideDir(homeDir, existing.homeDir) || isPathInsideDir(existing.homeDir, homeDir))
        );
        if (conflict) {
            return jsonResponse({ error: 'Exclusive folder conflicts with an existing user' }, 409);
        }
        if (await hasFilesInDir(db, homeDir)) {
            return jsonResponse({ error: '该用户名的专属目录仍有文件，请更换用户名' }, 409);
        }

        const now = Date.now();
        const passwordHash = await hashPassword(password);
        /** @type {import('../../utils/auth/userSpace.js').UserRecord} */
        const record = {
            username,
            displayName,
            passwordHash,
            passwordHistory: [passwordHash],
            homeDir,
            enabled: true,
            invitedBy: 'admin',
            inviteCounted: false,
            referralCount: 0,
            createdAt: now,
            updatedAt: now,
        };

        registry.users[username] = record;
        ensureUserInviteCode(registry, username);
        await writeUserRegistry(db, registry);

        return jsonResponse({
            success: true,
            user: toPublicUserInfo(record),
        }, 201);
    }

    if (request.method === 'PATCH') {
        let body;
        try {
            body = await request.json();
        } catch {
            return jsonResponse({ error: 'Invalid JSON body' }, 400);
        }

        const registry = await readUserRegistry(db);

        // 管理员更新注册模式 / IP 每日上限 / 种子邀请码
        if (body?.settings && typeof body.settings === 'object' && !body?.username) {
            const incoming = body.settings;
            const nextSettings = normalizeRegistrySettings({
                ...registry.settings,
                ...(incoming.registrationMode !== undefined ? { registrationMode: incoming.registrationMode } : {}),
                ...(incoming.maxRegistrationsPerIpPerDay !== undefined ? { maxRegistrationsPerIpPerDay: incoming.maxRegistrationsPerIpPerDay } : {}),
            });
            if (incoming.clearAdminInviteCode) {
                nextSettings.adminInviteCode = '';
            } else if (incoming.regenerateAdminInviteCode) {
                const used = new Set(Object.values(registry.users).map(u => String(u?.inviteCode || '').toUpperCase()).filter(Boolean));
                nextSettings.adminInviteCode = generateInviteCode(used);
            }
            registry.settings = nextSettings;
            await writeUserRegistry(db, registry);
            return jsonResponse({ success: true, settings: registry.settings });
        }

        const username = normalizeUsername(body?.username);
        if (!username) {
            return jsonResponse({ error: 'Invalid username' }, 400);
        }

        const existing = registry.users[username];
        if (!existing) {
            return jsonResponse({ error: 'User not found' }, 404);
        }

        let revokeSessions = false;
        if (typeof body.displayName === 'string') {
            existing.displayName = body.displayName.trim().slice(0, 64) || username;
        }
        if (typeof body.enabled === 'boolean') {
            if (existing.enabled !== false && body.enabled === false) {
                revokeSessions = true;
            }
            existing.enabled = body.enabled;
        }
        if (body.referralCount !== undefined) {
            const nextCount = Number(body.referralCount);
            if (!Number.isInteger(nextCount) || nextCount < 0) {
                return jsonResponse({ error: 'referralCount must be a non-negative integer' }, 400);
            }
            existing.referralCount = nextCount;
        }
        if (body.regenerateInviteCode) {
            existing.inviteCode = '';
        }
        if (typeof body.password === 'string' && body.password.length > 0) {
            const passwordCheck = validatePasswordPolicy(body.password, existing.username);
            if (!passwordCheck.ok) {
                return jsonResponse({ error: passwordCheck.error }, 400);
            }
            if (await isPasswordReused(body.password, existing, verifyPassword)) {
                return jsonResponse({ error: `新密码不能与最近使用过的 ${PASSWORD_HISTORY_LIMIT} 个密码相同` }, 400);
            }
            const newHash = await hashPassword(body.password);
            existing.passwordHistory = appendPasswordHistory(existing, newHash);
            existing.passwordHash = newHash;
            revokeSessions = true;
        }

        existing.updatedAt = Date.now();
        registry.users[username] = existing;
        ensureUserInviteCode(registry, username);
        await writeUserRegistry(db, registry);

        if (revokeSessions) {
            await destroySessionsForUsername(env, username);
        }

        return jsonResponse({
            success: true,
            user: toPublicUserInfo(existing),
            sessionsRevoked: revokeSessions,
        });
    }

    if (request.method === 'DELETE') {
        const url = new URL(request.url);
        let rawUsername = url.searchParams.get('username') || '';
        if (!rawUsername) {
            try {
                const body = await request.json();
                rawUsername = body?.username || '';
            } catch {
                rawUsername = '';
            }
        }

        const username = normalizeUsername(rawUsername);
        if (!username) {
            return jsonResponse({ error: 'Invalid username' }, 400);
        }

        const registry = await readUserRegistry(db);
        if (!registry.users[username]) {
            return jsonResponse({ error: 'User not found' }, 404);
        }

        delete registry.users[username];
        await writeUserRegistry(db, registry);
        await destroySessionsForUsername(env, username);

        return jsonResponse({
            success: true,
            username,
            filesPreserved: true,
        });
    }

    return jsonResponse({ error: 'Method not allowed' }, 405);
}
