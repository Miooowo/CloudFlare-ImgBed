import { validateAnySession } from "../../utils/auth/sessionManager.js";
import { fetchSecurityConfig } from "../../utils/sysConfig.js";
import { getDatabase } from "../../utils/databaseAdapter.js";
import {
    ensureUserInviteCode,
    normalizeUsername,
    readUserRegistry,
    toPublicUserInfo,
    writeUserRegistry,
} from "../../utils/auth/userSpace.js";
import { extractClientIp, getUploadQuotaStatus } from "../../utils/auth/uploadQuota.js";

/**
 * 会话检查接口
 * 用于前端路由守卫检查当前会话是否有效
 * 同时返回各端是否需要认证、注册模式、具名用户信息及上传额度
 */
export async function onRequestGet(context) {
    const { request, env } = context;

    // 读取安全配置，判断是否需要认证
    let securityConfig;
    try {
        securityConfig = await fetchSecurityConfig(env, { throwOnError: true });
    } catch (error) {
        console.error('Session check failed because security config could not be loaded:', error);
        return new Response(JSON.stringify({ error: 'Security config unavailable' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
        });
    }
    const adminUsername = securityConfig.auth.admin.adminUsername;
    const adminPassword = securityConfig.auth.admin.adminPassword;
    const userAuthCode = securityConfig.auth.user.authCode;

    const adminRequired = !!(adminUsername && adminUsername.trim()) || !!(adminPassword && adminPassword.trim());
    const userRequired = !!(userAuthCode && userAuthCode.trim());

    let db = null;
    let registry = { version: 1, settings: { registrationMode: 'open', adminInviteCode: '', maxRegistrationsPerIpPerDay: 3 }, users: {} };
    try {
        db = getDatabase(env);
        registry = await readUserRegistry(db);
    } catch {
        db = null;
    }
    const hasUsers = Object.keys(registry.users).length > 0;
    const registrationMode = registry.settings?.registrationMode || 'open';
    const uploadIp = extractClientIp(request);

    // 检查会话
    const sessionResult = await validateAnySession(env, request);
    if (sessionResult.valid) {
        const session = sessionResult.session;
        if (session.authType === 'user' && session.username) {
            const normalized = normalizeUsername(session.username);
            const user = normalized ? registry.users[normalized] : null;
            if (!user || user.enabled === false) {
                const guestQuota = await getUploadQuotaStatus({ db, uploadIp });
                return new Response(JSON.stringify({
                    valid: false,
                    adminRequired,
                    userRequired,
                    hasUsers,
                    registrationMode,
                    uploadQuota: guestQuota,
                }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            if (db && ensureUserInviteCode(registry, user.username).changed) {
                try {
                    await writeUserRegistry(db, registry);
                } catch {
                    // ignore best-effort backfill write error
                }
            }
            const userQuota = await getUploadQuotaStatus({
                db,
                actor: { isAdmin: false, username: user.username, homeDir: user.homeDir },
                userRecord: user,
                uploadIp,
            });
            return new Response(JSON.stringify({
                valid: true,
                authType: 'user',
                adminRequired,
                userRequired,
                hasUsers,
                registrationMode,
                user: toPublicUserInfo(user),
                uploadQuota: userQuota,
            }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        const isAdmin = session.authType === 'admin';
        const quota = await getUploadQuotaStatus({
            db,
            actor: isAdmin ? { isAdmin: true, username: '', homeDir: '' } : null,
            uploadIp,
        });
        return new Response(JSON.stringify({
            valid: true,
            authType: session.authType,
            adminRequired,
            userRequired,
            hasUsers,
            registrationMode,
            uploadQuota: quota,
        }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    const guestQuota = await getUploadQuotaStatus({ db, uploadIp });
    return new Response(JSON.stringify({
        valid: false,
        adminRequired,
        userRequired,
        hasUsers,
        registrationMode,
        uploadQuota: guestQuota,
    }), {
        status: 200, // 不再返回 401，让前端根据字段判断
        headers: { 'Content-Type': 'application/json' },
    });
}
