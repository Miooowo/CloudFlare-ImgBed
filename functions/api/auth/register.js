// @ts-check
/**
 * 用户自助注册 API（支持开放注册 / 仅邀请码 / 关闭三种模式）
 * 自动分配专属文件夹 users/<用户名>、唯一邀请码与防刷限流
 */

import { getDatabase } from '../../utils/databaseAdapter.js';
import { hashPassword } from '../../utils/auth/passwordHash.js';
import { createSession } from '../../utils/auth/sessionManager.js';
import {
    buildDefaultHomeDir,
    ensureUserInviteCode,
    findUserByInviteCode,
    hasFilesInDir,
    isPathInsideDir,
    readUserRegistry,
    toPublicUserInfo,
    validateNewUsername,
    validatePasswordPolicy,
    writeUserRegistry,
} from '../../utils/auth/userSpace.js';
import { checkAndRecordRegistrationIp, extractClientIp } from '../../utils/auth/uploadQuota.js';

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
 * 获取当前站点注册策略
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function onRequestGet(context) {
    const { env } = context;
    let registry;
    try {
        registry = await readUserRegistry(getDatabase(env));
    } catch {
        return jsonResponse({ error: 'Database unavailable' }, 503);
    }

    const mode = registry.settings.registrationMode;
    return jsonResponse({
        registrationMode: mode,
        registrationEnabled: mode !== 'closed',
        inviteRequired: mode === 'invite_only',
    });
}

/**
 * 处理用户自助注册
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function onRequestPost(context) {
    const { request, env } = context;

    let db;
    try {
        db = getDatabase(env);
    } catch {
        return jsonResponse({ error: 'Database unavailable' }, 503);
    }

    const registry = await readUserRegistry(db);
    const mode = registry.settings.registrationMode;
    if (mode === 'closed') {
        return jsonResponse({ error: '当前已关闭自助注册，请联系管理员创建账号' }, 403);
    }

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

    if (registry.users[username]) {
        return jsonResponse({ error: '该用户名已被注册' }, 409);
    }

    const homeDir = buildDefaultHomeDir(username);
    const conflict = Object.values(registry.users).find(existing =>
        existing?.homeDir && (isPathInsideDir(homeDir, existing.homeDir) || isPathInsideDir(existing.homeDir, homeDir))
    );
    if (conflict) {
        return jsonResponse({ error: '专属目录冲突，请更换用户名' }, 409);
    }
    if (await hasFilesInDir(db, homeDir)) {
        return jsonResponse({ error: '该用户名的专属目录仍有文件，请更换用户名' }, 409);
    }

    const rawInviteCode = typeof body?.inviteCode === 'string' ? body.inviteCode.trim() : '';
    /** @type {string | null} */
    let invitedBy = null;
    let inviteCounted = false;
    let referralNote = '';
    /** @type {import('../../utils/auth/userSpace.js').UserRecord | null} */
    let inviterToCredit = null;

    if (rawInviteCode) {
        const match = findUserByInviteCode(registry, rawInviteCode);
        if (!match || match.type === 'disabled') {
            return jsonResponse({ error: '邀请码无效或已停用' }, 400);
        }
        if (match.type === 'admin') {
            invitedBy = 'admin';
            inviteCounted = false;
        } else {
            inviterToCredit = match.user;
            invitedBy = match.user.username;
        }
    } else if (mode === 'invite_only') {
        return jsonResponse({ error: '当前需要有效邀请码才能注册' }, 400);
    }

    const clientIp = extractClientIp(request);
    const ipGate = await checkAndRecordRegistrationIp({
        db,
        ip: clientIp,
        maxPerDay: registry.settings.maxRegistrationsPerIpPerDay,
    });
    if (!ipGate.allowed) {
        return jsonResponse(
            { error: ipGate.error || '当前 IP 今日注册次数已达上限', retryAfterSec: ipGate.retryAfterSec },
            429,
            ipGate.retryAfterSec ? { 'Retry-After': String(ipGate.retryAfterSec) } : {}
        );
    }

    // 防刷：新用户 IP 与邀请人注册/最近登录 IP 相同时允许注册，但不计入邀请升级
    if (inviterToCredit) {
        const normClientIp = clientIp.toLowerCase();
        const inviterRegIp = String(inviterToCredit.registeredIp || '').trim().toLowerCase();
        const inviterLastIp = String(inviterToCredit.lastLoginIp || '').trim().toLowerCase();
        const isSameIp = Boolean(normClientIp) && (normClientIp === inviterRegIp || normClientIp === inviterLastIp);
        if (isSameIp) {
            inviteCounted = false;
            referralNote = '同 IP 注册不计入邀请升级';
        } else {
            inviterToCredit.referralCount = (Number(inviterToCredit.referralCount) || 0) + 1;
            inviterToCredit.updatedAt = Date.now();
            inviteCounted = true;
        }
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
        invitedBy,
        inviteCounted,
        referralCount: 0,
        registeredIp: clientIp,
        lastLoginIp: clientIp,
        createdAt: now,
        updatedAt: now,
    };

    registry.users[username] = record;
    ensureUserInviteCode(registry, username);
    await writeUserRegistry(db, registry);
    await ipGate.commit();

    try {
        const { cookie } = await createSession(env, 'user', username, { homeDir });
        return jsonResponse({
            success: true,
            user: toPublicUserInfo(record),
            referralCounted: inviteCounted,
            referralNote,
        }, 201, { 'Set-Cookie': cookie });
    } catch (error) {
        console.error('Self-registration succeeded but session creation failed:', error);
        return jsonResponse({
            success: true,
            user: toPublicUserInfo(record),
            referralCounted: inviteCounted,
            referralNote,
            warning: '账号已创建，请手动登录',
        }, 201);
    }
}
