import { fetchSecurityConfig } from "../../utils/sysConfig.js";
import { verifyPassword, rehashIfNeeded } from "../../utils/auth/passwordHash.js";
import { createSession } from "../../utils/auth/sessionManager.js";
import { getDatabase } from "../../utils/databaseAdapter.js";
import {
    ensureUserInviteCode,
    findUserByUsername,
    readUserRegistry,
    toPublicUserInfo,
    writeUserRegistry,
} from "../../utils/auth/userSpace.js";
import { extractClientIp } from "../../utils/auth/uploadQuota.js";

export async function onRequestPost(context) {
    const { request, env } = context;

    const jsonRequest = await request.json();

    // 具名用户登录（用户名 + 密码）
    if (typeof jsonRequest.username === 'string' && jsonRequest.username.trim() !== '') {
        const username = jsonRequest.username.trim();
        const password = typeof jsonRequest.password === 'string' ? jsonRequest.password : '';

        let db;
        try {
            db = getDatabase(env);
        } catch {
            return new Response(JSON.stringify({ error: 'Database unavailable' }), {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        const registry = await readUserRegistry(db);
        const user = await findUserByUsername(db, username);
        if (!user || user.enabled === false) {
            return new Response(JSON.stringify({ error: 'Invalid username or password' }), {
                status: 401,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        if (!user.passwordHash) {
            return new Response(JSON.stringify({ error: '该账号通过第三方登录创建，请使用第三方账号登录（登录后可设置密码）' }), {
                status: 401,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        const isValid = await verifyPassword(password, user.passwordHash);
        if (!isValid) {
            return new Response(JSON.stringify({ error: 'Invalid username or password' }), {
                status: 401,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        const regUser = registry.users[user.username] || user;
        const ensured = ensureUserInviteCode(registry, user.username);
        const loginIp = extractClientIp(request);
        let dirty = ensured.changed;
        if (loginIp && regUser.lastLoginIp !== loginIp) {
            regUser.lastLoginIp = loginIp;
            regUser.updatedAt = Date.now();
            dirty = true;
        }
        if (dirty) {
            try {
                await writeUserRegistry(db, registry);
            } catch (error) {
                console.warn('Failed to update user invite/login metadata:', error);
            }
        }

        try {
            const { cookie } = await createSession(env, 'user', regUser.username, { homeDir: regUser.homeDir });
            return new Response(JSON.stringify({
                success: true,
                authType: 'user',
                user: toPublicUserInfo(regUser),
            }), {
                status: 200,
                headers: {
                    'Content-Type': 'application/json',
                    'Set-Cookie': cookie,
                },
            });
        } catch (error) {
            console.error('Named user login failed while creating the session:', error);
            const message = error && error.message ? error.message : 'Failed to create session';
            return new Response(JSON.stringify({ error: message }), {
                status: 500,
                headers: { 'Content-Type': 'application/json' },
            });
        }
    }

    const authCode = jsonRequest.authCode;

    // 读取安全设置
    let securityConfig;
    try {
        securityConfig = await fetchSecurityConfig(env, { throwOnError: true });
    } catch (error) {
        console.error('User login blocked because security config could not be loaded:', error);
        return new Response('Security config unavailable', { status: 503 });
    }
    const rightAuthCode = securityConfig.auth.user.authCode;

    // 验证 authCode（兼容明文、SHA-256 和 PBKDF2 三种存储格式）
    if (rightAuthCode !== undefined && rightAuthCode !== '') {
        const isValid = await verifyPassword(authCode, rightAuthCode);
        if (!isValid) {
            return new Response('Unauthorized', { status: 401 });
        }

        // 登录成功后，自动升级旧版哈希为 PBKDF2
        await rehashIfNeeded(getDatabase(env), authCode, rightAuthCode, 'auth.user.authCode');
    }

    // 创建会话并通过 HttpOnly Cookie 返回
    try {
        const { cookie } = await createSession(env, 'user');
        return new Response('Login success', {
            status: 200,
            headers: {
                'Set-Cookie': cookie,
            },
        });
    } catch (error) {
        console.error('User login failed while creating the session:', error);
        const message = error && error.message ? error.message : 'Failed to create session';
        return new Response(message, {
            status: 500,
            headers: { 'Content-Type': 'text/plain; charset=UTF-8' },
        });
    }
}
