/**
 * 会话管理工具
 * 使用数据库存储会话，通过 HttpOnly Cookie 传递会话 Token
 * 管理端和用户端使用独立的 Cookie（admin_session / user_session）
 */

import { generateSessionToken } from './passwordHash.js';
import { getDatabase } from '../databaseAdapter.js';
import { fetchSecurityConfig } from '../sysConfig.js';
import { normalizeSessionMaxAgeDays, sessionMaxAgeDaysToTtl } from './sessionConfig.js';

const SESSION_PREFIX = 'manage@session@';

// Cookie 名称映射
const COOKIE_NAMES = {
    admin: 'admin_session',
    user: 'user_session',
};

/**
 * 创建新会话
 * @param {Object} env - 环境变量
 * @param {string} authType - 认证类型 ('admin' | 'user')
 * @param {string} [username] - 用户名（管理员或具名用户登录时使用）
 * @param {{ homeDir?: string }} [extra] - 附加会话元数据
 * @returns {Promise<{token: string, cookie: string}>}
 */
export async function createSession(env, authType, username = '', extra = {}) {
    // 读取安全策略配置
    const securityConfig = await fetchSecurityConfig(env);
    const accessConfig = securityConfig.access || {};
    const secure = accessConfig.sessionSecure ?? false;
    const rawMaxAgeDays = authType === 'admin'
        ? (accessConfig.adminSessionMaxAge ?? 14)
        : (accessConfig.userSessionMaxAge ?? 14);
    const maxAgeDays = normalizeSessionMaxAgeDays(rawMaxAgeDays);
    const maxAge = sessionMaxAgeDaysToTtl(maxAgeDays);

    const db = getDatabase(env);
    const token = generateSessionToken();
    const sessionData = {
        authType,
        username,
        createdAt: Date.now(),
        expiresAt: Date.now() + maxAge * 1000,
    };
    if (extra && typeof extra.homeDir === 'string' && extra.homeDir) {
        sessionData.homeDir = extra.homeDir;
    }

    const sessionKey = `${SESSION_PREFIX}${token}`;
    const sessionValue = JSON.stringify(sessionData);
    let cookieToken = token;
    try {
        await db.put(sessionKey, sessionValue, {
            expirationTtl: maxAge,
        });
    } catch (error) {
        if (isKvWriteLimit(error)) {
            // 当日 KV 写入额度用尽时不再写库，改为签名 Cookie。过期时间仍在签名里。
            cookieToken = await signSession(securityConfig, sessionData);
        } else {
            // KV 会拒绝不合法的 expirationTtl。会话是否过期以 expiresAt 为准，没有 TTL 也能登录。
            console.error('Session write with expirationTtl failed, retrying without TTL:', error);
            try {
                await db.put(sessionKey, sessionValue);
            } catch (retryError) {
                if (!isKvWriteLimit(retryError)) {
                    console.error('Session write failed:', retryError);
                    const detail = retryError && retryError.message ? retryError.message : String(retryError);
                    throw new Error(`Failed to create session: ${detail}`);
                }
                cookieToken = await signSession(securityConfig, sessionData);
            }
        }
    }

    const cookieName = COOKIE_NAMES[authType] || 'session';
    const cookie = buildSessionCookie(cookieName, cookieToken, maxAge, secure);
    return { token: cookieToken, cookie };
}

/**
 * 验证会话（按 authType 读取对应的 Cookie）
 * @param {Object} env - 环境变量
 * @param {Request} request - 请求对象
 * @param {string} authType - 要验证的认证类型 ('admin' | 'user')
 * @returns {Promise<{valid: boolean, session?: Object}>}
 */
export async function validateSession(env, request, authType) {
    const cookieName = COOKIE_NAMES[authType] || 'session';
    const token = getCookieValue(request, cookieName);
    if (!token) {
        return { valid: false };
    }

    if (token.startsWith('s1.')) {
        return verifySignedSession(env, token, authType);
    }

    const db = getDatabase(env);
    const sessionStr = await db.get(`${SESSION_PREFIX}${token}`);
    if (!sessionStr) {
        return { valid: false };
    }

    try {
        const session = JSON.parse(sessionStr);
        // 验证 authType 匹配
        if (session.authType !== authType) {
            return { valid: false };
        }
        if (Date.now() > session.expiresAt) {
            await db.delete(`${SESSION_PREFIX}${token}`);
            return { valid: false };
        }
        return { valid: true, session };
    } catch {
        return { valid: false };
    }
}

/**
 * 验证任意有效会话（不限 authType，用于 sessionCheck 接口）
 * @param {Object} env - 环境变量
 * @param {Request} request - 请求对象
 * @returns {Promise<{valid: boolean, session?: Object}>}
 */
export async function validateAnySession(env, request) {
    // 优先检查 admin，再检查 user
    const adminResult = await validateSession(env, request, 'admin');
    if (adminResult.valid) return adminResult;

    const userResult = await validateSession(env, request, 'user');
    if (userResult.valid) return userResult;

    return { valid: false };
}

/**
 * 销毁会话
 * @param {Object} env - 环境变量
 * @param {Request} request - 请求对象
 * @param {string} [authType] - 要销毁的认证类型，不传则销毁所有
 * @returns {Promise<string|string[]>} 清除 Cookie 的 Set-Cookie 头
 */
export async function destroySession(env, request, authType) {
    // 读取安全策略配置
    const securityConfig = await fetchSecurityConfig(env);
    const secure = securityConfig.access?.sessionSecure ?? false;

    const db = getDatabase(env);

    if (authType) {
        // 销毁指定类型的会话
        const cookieName = COOKIE_NAMES[authType] || 'session';
        const token = getCookieValue(request, cookieName);
        await deleteStoredSession(db, token);
        return buildSessionCookie(cookieName, '', 0, secure);
    } else {
        // 销毁所有类型的会话
        const cookies = [];
        for (const [type, cookieName] of Object.entries(COOKIE_NAMES)) {
            const token = getCookieValue(request, cookieName);
            await deleteStoredSession(db, token);
            cookies.push(buildSessionCookie(cookieName, '', 0, secure));
        }
        return cookies;
    }
}

/**
 * 按认证类型批量清除会话
 * @param {Object} env - 环境变量
 * @param {string} authType - 要清除的认证类型 ('admin' | 'user')
 * @returns {Promise<number>} 清除的会话数量
 */
export async function destroySessionsByAuthType(env, authType) {
    const db = getDatabase(env);
    let destroyed = 0;

    let cursor = undefined;
    let hasMore = true;

    while (hasMore) {
        const listOptions = { prefix: SESSION_PREFIX };
        if (cursor) {
            listOptions.cursor = cursor;
        }

        const result = await db.list(listOptions);
        const keys = result.keys || [];

        for (const key of keys) {
            try {
                const sessionStr = await db.get(key.name);
                if (sessionStr) {
                    const session = JSON.parse(sessionStr);
                    if (session.authType === authType) {
                        await db.delete(key.name);
                        destroyed++;
                    }
                }
            } catch {
                await db.delete(key.name);
                destroyed++;
            }
        }

        cursor = result.cursor;
        hasMore = !result.list_complete && cursor;
    }

    return destroyed;
}

/**
 * 清除指定具名用户的全部已存储会话
 * @param {Object} env - 环境变量
 * @param {string} username - 用户名
 * @returns {Promise<number>} 清除的会话数量
 */
export async function destroySessionsForUsername(env, username) {
    const normalized = String(username || '').trim().toLowerCase();
    if (!normalized) return 0;

    const db = getDatabase(env);
    let destroyed = 0;

    let cursor = undefined;
    let hasMore = true;

    while (hasMore) {
        const listOptions = { prefix: SESSION_PREFIX };
        if (cursor) {
            listOptions.cursor = cursor;
        }

        const result = await db.list(listOptions);
        const keys = result.keys || [];

        for (const key of keys) {
            try {
                const sessionStr = await db.get(key.name);
                if (sessionStr) {
                    const session = JSON.parse(sessionStr);
                    if (session.authType === 'user' &&
                        String(session.username || '').trim().toLowerCase() === normalized) {
                        await db.delete(key.name);
                        destroyed++;
                    }
                }
            } catch {
                await db.delete(key.name);
                destroyed++;
            }
        }

        cursor = result.cursor;
        hasMore = !result.list_complete && cursor;
    }

    return destroyed;
}

function isKvWriteLimit(error) {
    const message = String(error && error.message ? error.message : error);
    return message.includes('limit exceeded');
}

function sessionKeyMaterial(securityConfig) {
    const adminPassword = securityConfig && securityConfig.auth && securityConfig.auth.admin
        ? securityConfig.auth.admin.adminPassword
        : '';
    const authCode = securityConfig && securityConfig.auth && securityConfig.auth.user
        ? securityConfig.auth.user.authCode
        : '';
    if (typeof adminPassword === 'string' && adminPassword) return adminPassword;
    if (typeof authCode === 'string' && authCode) return authCode;
    return '';
}

async function importHmacKey(material) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
    return crypto.subtle.importKey('raw', digest, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function bytesToBase64Url(bytes) {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value) {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

async function signSession(securityConfig, sessionData) {
    const material = sessionKeyMaterial(securityConfig);
    if (!material) {
        throw new Error('Failed to create session: KV put() limit exceeded for the day.');
    }
    const body = {
        authType: sessionData.authType,
        username: sessionData.username,
        createdAt: sessionData.createdAt,
        expiresAt: sessionData.expiresAt,
    };
    if (sessionData.homeDir) {
        body.homeDir = sessionData.homeDir;
    }
    const payload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(body)));
    const key = await importHmacKey(material);
    const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
    return `s1.${payload}.${bytesToBase64Url(signature)}`;
}

async function verifySignedSession(env, token, authType) {
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== 's1') {
        return { valid: false };
    }

    const securityConfig = await fetchSecurityConfig(env);
    const material = sessionKeyMaterial(securityConfig);
    if (!material) {
        return { valid: false };
    }

    try {
        const key = await importHmacKey(material);
        const signature = base64UrlToBytes(parts[2]);
        const validSignature = await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(parts[1]));
        if (!validSignature) {
            return { valid: false };
        }
        const session = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
        if (session.authType !== authType || Date.now() > session.expiresAt) {
            return { valid: false };
        }
        return { valid: true, session };
    } catch {
        return { valid: false };
    }
}

async function deleteStoredSession(db, token) {
    if (!token || token.startsWith('s1.')) return;
    try {
        await db.delete(`${SESSION_PREFIX}${token}`);
    } catch (error) {
        console.error('Failed to delete stored session:', error);
    }
}

/**
 * 从请求中提取指定 Cookie 的值
 * @param {Request} request - 请求对象
 * @param {string} name - Cookie 名称
 * @returns {string|null}
 */
function getCookieValue(request, name) {
    const cookieHeader = request.headers.get('Cookie');
    if (!cookieHeader) return null;

    const regex = new RegExp('(^|;\\s*)' + name + '=([^;]+)');
    const match = cookieHeader.match(regex);
    return match ? match[2] : null;
}

/**
 * 构建 Set-Cookie 头的值
 * @param {string} name - Cookie 名称
 * @param {string} token - 会话 Token
 * @param {number} maxAge - 最大存活时间（秒）
 * @param {boolean} secure - 是否添加 Secure 属性
 * @returns {string}
 */
function buildSessionCookie(name, token, maxAge, secure = false) {
    const parts = [
        `${name}=${token}`,
        `Path=/`,
        `HttpOnly`,
        `SameSite=Strict`,
        `Max-Age=${maxAge}`,
    ];
    if (secure) {
        parts.push('Secure');
    }
    return parts.join('; ');
}
