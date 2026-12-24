// @ts-check
/**
 * 第三方 OAuth 2.0 登录与账号绑定工具（Discord / Google / GitHub）
 * 零外部依赖，兼容 Cloudflare Pages / Workers / Node 服务
 */

import { getDatabase } from '../databaseAdapter.js';
import { createSession, validateSession } from './sessionManager.js';
import {
    buildDefaultHomeDir,
    buildOAuthUsernameCandidate,
    ensureUserInviteCode,
    findUserByInviteCode,
    findUserByOAuth,
    hasFilesInDir,
    isPathInsideDir,
    normalizeUsername,
    readUserRegistry,
    toPublicUserInfo,
    writeUserRegistry,
} from './userSpace.js';
import { checkAndRecordRegistrationIp, extractClientIp } from './uploadQuota.js';

export const OAUTH_STATE_COOKIE = 'oauth_state';
export const OAUTH_BIND_COOKIE = 'oauth_bind_pending';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_BIND_TTL_MS = 2 * 60 * 1000;

/**
 * @typedef {import('./userSpace.js').OAuthProviderId} OAuthProviderId
 */

/**
 * @typedef {Object} OAuthProviderConfig
 * @property {OAuthProviderId} id
 * @property {string} name
 * @property {string} clientId
 * @property {string} clientSecret
 * @property {string} authorizeUrl
 * @property {string} tokenUrl
 * @property {string} scope
 */

/**
 * @typedef {Object} OAuthProfile
 * @property {string} id
 * @property {string} username
 * @property {string} displayName
 * @property {string} email
 * @property {boolean} emailVerified
 * @property {string} avatar
 */

/** @type {OAuthProviderId[]} */
export const SUPPORTED_OAUTH_PROVIDERS = ['discord', 'google', 'github'];

const PROVIDER_META = {
    discord: {
        name: 'Discord',
        clientIdEnv: 'DISCORD_CLIENT_ID',
        clientSecretEnv: 'DISCORD_CLIENT_SECRET',
        authorizeUrl: 'https://discord.com/api/oauth2/authorize',
        tokenUrl: 'https://discord.com/api/oauth2/token',
        scope: 'identify email',
    },
    google: {
        name: 'Google',
        clientIdEnv: 'GOOGLE_CLIENT_ID',
        clientSecretEnv: 'GOOGLE_CLIENT_SECRET',
        authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        scope: 'openid email profile',
    },
    github: {
        name: 'GitHub',
        clientIdEnv: 'GITHUB_CLIENT_ID',
        clientSecretEnv: 'GITHUB_CLIENT_SECRET',
        authorizeUrl: 'https://github.com/login/oauth/authorize',
        tokenUrl: 'https://github.com/login/oauth/access_token',
        scope: 'read:user user:email',
    },
};

/**
 * 读取某个平台的 OAuth 配置
 * @param {any} env
 * @param {OAuthProviderId} provider
 * @returns {OAuthProviderConfig | null}
 */
export function getOAuthProviderConfig(env, provider) {
    const meta = PROVIDER_META[provider];
    if (!meta) return null;
    const clientId = String(env?.[meta.clientIdEnv] || '').trim();
    const clientSecret = String(env?.[meta.clientSecretEnv] || '').trim();
    if (!clientId || !clientSecret) return null;
    return {
        id: provider,
        name: meta.name,
        clientId,
        clientSecret,
        authorizeUrl: meta.authorizeUrl,
        tokenUrl: meta.tokenUrl,
        scope: meta.scope,
    };
}

/**
 * 列出所有支持的第三方平台及启用状态（不泄露任何密钥）
 * @param {any} env
 * @returns {Array<{ id: OAuthProviderId, name: string, enabled: boolean }>}
 */
export function listOAuthProvidersStatus(env) {
    return SUPPORTED_OAUTH_PROVIDERS.map(id => ({
        id,
        name: PROVIDER_META[id].name,
        enabled: Boolean(getOAuthProviderConfig(env, id)),
    }));
}

/**
 * 解析回调基础域名（优先 OAUTH_CALLBACK_BASE_URL，回退到当前请求 origin）
 * @param {any} env
 * @param {Request} request
 * @returns {string}
 */
export function resolveOAuthCallbackBaseUrl(env, request) {
    const configured = String(env?.OAUTH_CALLBACK_BASE_URL || '').trim().replace(/\/+$/, '');
    if (configured && /^https?:\/\//i.test(configured)) {
        return configured;
    }
    return new URL(request.url).origin;
}

/**
 * 生成某平台的 OAuth 回调 URL
 * @param {any} env
 * @param {Request} request
 * @param {OAuthProviderId} provider
 * @returns {string}
 */
export function buildOAuthRedirectUri(env, request, provider) {
    return `${resolveOAuthCallbackBaseUrl(env, request)}/api/auth/oauth/${provider}/callback`;
}

/**
 * 校验并规范化站内回跳路径，防止开放重定向
 * @param {unknown} raw
 * @param {string} [fallback='/my-files']
 * @returns {string}
 */
export function sanitizeReturnTo(raw, fallback = '/my-files') {
    const value = String(raw || '').trim();
    if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
        return fallback;
    }
    return value;
}

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function bytesToBase64Url(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * @param {string} value
 * @returns {Uint8Array}
 */
function base64UrlToBytes(value) {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

/**
 * 推导 OAuth state HMAC 签名密钥（绑定对应平台 Client Secret）
 * @param {OAuthProviderConfig} config
 * @returns {Promise<CryptoKey>}
 */
async function importStateSigningKey(config) {
    const material = `imgbed-oauth-state:${config.id}:${config.clientSecret}`;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
    return crypto.subtle.importKey('raw', digest, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

/**
 * 签发防 CSRF 的 OAuth state Cookie 值
 * @param {OAuthProviderConfig} config
 * @param {{ provider: OAuthProviderId, mode: 'login' | 'bind', bindUsername?: string, inviteCode?: string, returnTo: string }} payload
 * @returns {Promise<{ nonce: string, cookieValue: string }>}
 */
export async function createSignedOAuthState(config, payload) {
    const rand = new Uint8Array(16);
    crypto.getRandomValues(rand);
    const nonce = bytesToBase64Url(rand);
    const body = JSON.stringify({
        nonce,
        provider: payload.provider,
        mode: payload.mode,
        bindUsername: payload.bindUsername || '',
        inviteCode: payload.inviteCode || '',
        returnTo: sanitizeReturnTo(payload.returnTo),
        exp: Date.now() + OAUTH_STATE_TTL_MS,
    });
    const encoded = bytesToBase64Url(new TextEncoder().encode(body));
    const key = await importStateSigningKey(config);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded)));
    return {
        nonce,
        cookieValue: `o1.${encoded}.${bytesToBase64Url(sig)}`,
    };
}

/**
 * 校验回调中的 OAuth state 参数与 Cookie 签名
 * @param {OAuthProviderConfig} config
 * @param {string | null} cookieValue
 * @param {string | null} stateParam
 * @returns {Promise<{ ok: boolean, state?: any }>}
 */
export async function verifySignedOAuthState(config, cookieValue, stateParam) {
    if (!cookieValue || !stateParam) return { ok: false };
    const parts = String(cookieValue).split('.');
    if (parts.length !== 3 || parts[0] !== 'o1') return { ok: false };
    try {
        const key = await importStateSigningKey(config);
        const signature = base64UrlToBytes(parts[2]);
        const valid = await crypto.subtle.verify(
            'HMAC',
            key,
            /** @type {BufferSource} */ (signature),
            new TextEncoder().encode(parts[1])
        );
        if (!valid) return { ok: false };
        const parsed = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
        if (!parsed || parsed.provider !== config.id) return { ok: false };
        if (parsed.nonce !== stateParam) return { ok: false };
        if (!parsed.exp || Date.now() > Number(parsed.exp)) return { ok: false };
        return { ok: true, state: parsed };
    } catch {
        return { ok: false };
    }
}

/**
 * 推导 OAuth 绑定凭证 HMAC 签名密钥
 * @param {OAuthProviderConfig} config
 * @returns {Promise<CryptoKey>}
 */
async function importBindSigningKey(config) {
    const material = `imgbed-oauth-bind:${config.id}:${config.clientSecret}`;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
    return crypto.subtle.importKey('raw', digest, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

/**
 * 签发短期同源绑定凭证 Cookie 值（用于在 SameSite=Strict 下安全完成绑定）
 * @param {OAuthProviderConfig} config
 * @param {{ provider: OAuthProviderId, bindUsername: string, identity: import('./userSpace.js').OAuthIdentity }} payload
 * @returns {Promise<string>}
 */
export async function createSignedOAuthBindToken(config, payload) {
    const body = JSON.stringify({
        provider: payload.provider,
        bindUsername: payload.bindUsername,
        identity: payload.identity,
        exp: Date.now() + OAUTH_BIND_TTL_MS,
    });
    const encoded = bytesToBase64Url(new TextEncoder().encode(body));
    const key = await importBindSigningKey(config);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded)));
    return `b1.${encoded}.${bytesToBase64Url(sig)}`;
}

/**
 * 校验同源绑定凭证 Cookie 签名与有效期
 * @param {any} env
 * @param {string | null} cookieValue
 * @returns {Promise<{ ok: boolean, pending?: { provider: OAuthProviderId, bindUsername: string, identity: import('./userSpace.js').OAuthIdentity, exp: number }, config?: OAuthProviderConfig }>}
 */
export async function verifySignedOAuthBindToken(env, cookieValue) {
    if (!cookieValue) return { ok: false };
    const parts = String(cookieValue).split('.');
    if (parts.length !== 3 || parts[0] !== 'b1') return { ok: false };
    try {
        const parsed = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
        const provider = /** @type {OAuthProviderId} */ (parsed?.provider);
        if (!SUPPORTED_OAUTH_PROVIDERS.includes(provider)) return { ok: false };
        const config = getOAuthProviderConfig(env, provider);
        if (!config) return { ok: false };
        const key = await importBindSigningKey(config);
        const signature = base64UrlToBytes(parts[2]);
        const valid = await crypto.subtle.verify(
            'HMAC',
            key,
            /** @type {BufferSource} */ (signature),
            new TextEncoder().encode(parts[1])
        );
        if (!valid) return { ok: false };
        if (!parsed.exp || Date.now() > Number(parsed.exp)) return { ok: false };
        if (!parsed.bindUsername || !parsed.identity?.id) return { ok: false };
        return { ok: true, pending: parsed, config };
    } catch {
        return { ok: false };
    }
}

/**
 * 校验并写入第三方账号绑定记录
 * @param {{ db: any, registry: import('./userSpace.js').UserRegistry, username: string, provider: OAuthProviderId, providerName: string, identity: import('./userSpace.js').OAuthIdentity }} params
 * @returns {Promise<{ ok: boolean, status?: number, error?: string, user?: import('./userSpace.js').UserRecord }>}
 */
async function commitOAuthBind({ db, registry, username, provider, providerName, identity }) {
    const currentUser = registry.users[username];
    if (!currentUser || currentUser.enabled === false) {
        return { ok: false, status: 401, error: '账号不存在或已被禁用' };
    }
    const existingOwner = findUserByOAuth(registry, provider, identity.id);
    if (existingOwner && existingOwner.username !== currentUser.username) {
        return { ok: false, status: 409, error: `该 ${providerName} 账号已绑定到其他用户` };
    }
    currentUser.oauth = {
        ...(currentUser.oauth || {}),
        [provider]: identity,
    };
    currentUser.updatedAt = Date.now();
    registry.users[currentUser.username] = currentUser;
    await writeUserRegistry(db, registry);
    return { ok: true, user: currentUser };
}

/**
 * @param {Request} request
 * @param {string} name
 * @returns {string | null}
 */
function readCookie(request, name) {
    const header = request?.headers?.get?.('Cookie');
    if (!header) return null;
    const match = header.match(new RegExp(`(^|;\\s*)${name}=([^;]+)`));
    return match ? match[2] : null;
}

/**
 * @param {string} name
 * @param {string} value
 * @param {number} maxAge
 * @param {boolean} secure
 * @param {'Lax' | 'Strict'} [sameSite='Lax']
 * @returns {string}
 */
function buildCookie(name, value, maxAge, secure, sameSite = 'Lax') {
    const parts = [
        `${name}=${value}`,
        `Max-Age=${maxAge}`,
        'Path=/',
        'HttpOnly',
        `SameSite=${sameSite}`,
    ];
    if (secure) parts.push('Secure');
    return parts.join('; ');
}

/**
 * @param {string} url
 * @param {string[]} cookies
 * @returns {Response}
 */
function redirectWithCookies(url, cookies = []) {
    const headers = new Headers({ Location: url, 'Cache-Control': 'no-store' });
    for (const cookie of cookies) {
        headers.append('Set-Cookie', cookie);
    }
    return new Response(null, { status: 302, headers });
}

/**
 * @param {string} baseUrl
 * @param {string} message
 * @param {boolean} secure
 * @returns {Response}
 */
function redirectOAuthError(baseUrl, message, secure) {
    const clearState = buildCookie(OAUTH_STATE_COOKIE, '', 0, secure);
    const sep = baseUrl.includes('?') ? '&' : '?';
    return redirectWithCookies(`${baseUrl}${sep}oauth_error=${encodeURIComponent(message)}`, [clearState]);
}

/**
 * 构建第三方授权页跳转 URL
 * @param {OAuthProviderConfig} config
 * @param {string} redirectUri
 * @param {string} nonce
 * @returns {string}
 */
export function buildProviderAuthorizeUrl(config, redirectUri, nonce) {
    const params = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: config.scope,
        state: nonce,
    });
    if (config.id === 'google') {
        params.set('access_type', 'online');
        params.set('prompt', 'select_account');
    }
    return `${config.authorizeUrl}?${params.toString()}`;
}

/**
 * 用授权码换取 access_token
 * @param {OAuthProviderConfig} config
 * @param {string} code
 * @param {string} redirectUri
 * @returns {Promise<string>}
 */
async function exchangeCodeForToken(config, code, redirectUri) {
    const body = new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
    });
    const res = await fetch(config.tokenUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
            'User-Agent': 'CloudFlare-ImgBed',
        },
        body: body.toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.access_token) {
        const msg = data?.error_description || data?.error || `Token exchange failed (${res.status})`;
        throw new Error(String(msg));
    }
    return String(data.access_token);
}

/**
 * 从第三方平台拉取标准化用户资料
 * @param {OAuthProviderId} provider
 * @param {string} accessToken
 * @returns {Promise<OAuthProfile>}
 */
async function fetchOAuthProfile(provider, accessToken) {
    const authHeaders = {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'User-Agent': 'CloudFlare-ImgBed',
    };

    if (provider === 'discord') {
        const res = await fetch('https://discord.com/api/users/@me', { headers: authHeaders });
        if (!res.ok) throw new Error(`Discord userinfo failed (${res.status})`);
        const data = await res.json();
        const id = String(data?.id || '').trim();
        if (!id) throw new Error('Discord profile missing id');
        const avatar = data.avatar
            ? `https://cdn.discordapp.com/avatars/${encodeURIComponent(id)}/${encodeURIComponent(String(data.avatar))}.png`
            : '';
        return {
            id,
            username: String(data.username || `discord_${id}`),
            displayName: String(data.global_name || data.username || 'Discord User').slice(0, 64),
            email: String(data.email || ''),
            emailVerified: Boolean(data.verified),
            avatar,
        };
    }

    if (provider === 'google') {
        const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: authHeaders });
        if (!res.ok) throw new Error(`Google userinfo failed (${res.status})`);
        const data = await res.json();
        const id = String(data?.sub || '').trim();
        if (!id) throw new Error('Google profile missing sub');
        const emailPrefix = typeof data.email === 'string' && data.email.includes('@')
            ? data.email.split('@')[0]
            : '';
        return {
            id,
            username: String(emailPrefix || data.name || `google_${id}`),
            displayName: String(data.name || emailPrefix || 'Google User').slice(0, 64),
            email: String(data.email || ''),
            emailVerified: Boolean(data.email_verified),
            avatar: String(data.picture || ''),
        };
    }

    // github
    const res = await fetch('https://api.github.com/user', { headers: authHeaders });
    if (!res.ok) throw new Error(`GitHub userinfo failed (${res.status})`);
    const data = await res.json();
    const id = String(data?.id ?? '').trim();
    if (!id) throw new Error('GitHub profile missing id');

    let email = String(data.email || '');
    let emailVerified = Boolean(email);
    if (!email) {
        try {
            const emailRes = await fetch('https://api.github.com/user/emails', { headers: authHeaders });
            if (emailRes.ok) {
                const emails = await emailRes.json();
                if (Array.isArray(emails)) {
                    const primary = emails.find(e => e && e.primary && e.verified)
                        || emails.find(e => e && e.verified)
                        || emails[0];
                    if (primary?.email) {
                        email = String(primary.email);
                        emailVerified = Boolean(primary.verified);
                    }
                }
            }
        } catch {
            // optional email lookup failure should not block login
        }
    }

    return {
        id,
        username: String(data.login || `github_${id}`),
        displayName: String(data.name || data.login || 'GitHub User').slice(0, 64),
        email,
        emailVerified,
        avatar: String(data.avatar_url || ''),
    };
}

/**
 * 启动 OAuth 授权跳转
 * @param {any} context
 * @param {OAuthProviderId} provider
 * @returns {Promise<Response>}
 */
export async function handleOAuthStart(context, provider) {
    const { request, env } = context;
    const url = new URL(request.url);
    const secure = url.protocol === 'https:';
    const config = getOAuthProviderConfig(env, provider);
    if (!config) {
        return redirectOAuthError('/user-login', `${PROVIDER_META[provider]?.name || provider} 登录尚未配置密钥`, secure);
    }

    const mode = url.searchParams.get('mode') === 'bind' ? 'bind' : 'login';
    const returnTo = sanitizeReturnTo(url.searchParams.get('returnTo'), '/my-files');
    const inviteCode = String(url.searchParams.get('invite') || '').trim();
    let bindUsername = '';

    if (mode === 'bind') {
        const sessionCheck = await validateSession(env, request, 'user');
        const normalized = normalizeUsername(sessionCheck?.session?.username);
        if (!sessionCheck?.valid || !normalized) {
            return redirectOAuthError('/user-login', '请先登录后再绑定第三方账号', secure);
        }
        bindUsername = normalized;
    }

    const { nonce, cookieValue } = await createSignedOAuthState(config, {
        provider,
        mode,
        bindUsername,
        inviteCode,
        returnTo,
    });
    const redirectUri = buildOAuthRedirectUri(env, request, provider);
    const authorizeUrl = buildProviderAuthorizeUrl(config, redirectUri, nonce);
    const stateCookie = buildCookie(OAUTH_STATE_COOKIE, cookieValue, Math.floor(OAUTH_STATE_TTL_MS / 1000), secure);
    return redirectWithCookies(authorizeUrl, [stateCookie]);
}

/**
 * 处理第三方 OAuth 回调
 * @param {any} context
 * @param {OAuthProviderId} provider
 * @returns {Promise<Response>}
 */
export async function handleOAuthCallback(context, provider) {
    const { request, env } = context;
    const url = new URL(request.url);
    const secure = url.protocol === 'https:';
    const clearStateCookie = buildCookie(OAUTH_STATE_COOKIE, '', 0, secure);
    const config = getOAuthProviderConfig(env, provider);
    if (!config) {
        return redirectOAuthError('/user-login', `${PROVIDER_META[provider]?.name || provider} 登录尚未配置密钥`, secure);
    }

    const providerErr = url.searchParams.get('error_description') || url.searchParams.get('error');
    if (providerErr) {
        return redirectOAuthError('/user-login', `授权已取消或失败：${providerErr}`, secure);
    }

    const code = url.searchParams.get('code');
    const stateParam = url.searchParams.get('state');
    const stateCookie = readCookie(request, OAUTH_STATE_COOKIE);
    const stateCheck = await verifySignedOAuthState(config, stateCookie, stateParam);
    if (!stateCheck.ok || !code) {
        return redirectOAuthError('/user-login', '登录状态校验失败，请重试', secure);
    }
    const state = stateCheck.state;
    const returnTo = sanitizeReturnTo(state.returnTo, '/my-files');
    const errorTarget = state.mode === 'bind' ? '/my-files' : '/user-login';

    let profile;
    try {
        const redirectUri = buildOAuthRedirectUri(env, request, provider);
        const accessToken = await exchangeCodeForToken(config, code, redirectUri);
        profile = await fetchOAuthProfile(provider, accessToken);
    } catch (error) {
        const msg = error && error.message ? error.message : '第三方授权校验失败';
        return redirectOAuthError(errorTarget, msg, secure);
    }

    let db;
    try {
        db = getDatabase(env);
    } catch {
        return redirectOAuthError(errorTarget, '数据库暂不可用，请稍后重试', secure);
    }

    const registry = await readUserRegistry(db);
    const now = Date.now();
    const identityRecord = {
        id: profile.id,
        username: profile.username,
        displayName: profile.displayName,
        email: profile.email,
        avatar: profile.avatar,
        linkedAt: now,
    };

    // 绑定模式：将第三方账号绑定到当前已登录账号
    // user_session 使用 SameSite=Strict，跨站回调 GET 不会携带；此时签发短期 Strict 凭证交由同源 POST 完成绑定
    if (state.mode === 'bind') {
        const bindUsername = normalizeUsername(state.bindUsername);
        if (!bindUsername) {
            return redirectOAuthError('/user-login', '绑定参数无效，请重新发起绑定', secure);
        }
        const sessionCheck = await validateSession(env, request, 'user');
        if (sessionCheck?.valid) {
            const currentUsername = normalizeUsername(sessionCheck?.session?.username);
            if (!currentUsername || currentUsername !== bindUsername) {
                return redirectOAuthError('/my-files', '当前登录账号与发起绑定的账号不一致，请重新绑定', secure);
            }
            const commit = await commitOAuthBind({
                db,
                registry,
                username: currentUsername,
                provider,
                providerName: config.name,
                identity: identityRecord,
            });
            if (!commit.ok) {
                return redirectOAuthError('/my-files', commit.error || '绑定失败', secure);
            }
            const sep = returnTo.includes('?') ? '&' : '?';
            return redirectWithCookies(`${returnTo}${sep}oauth_ok=${encodeURIComponent(`已成功绑定 ${config.name} 账号`)}`, [clearStateCookie]);
        }

        const targetUser = registry.users[bindUsername];
        if (!targetUser || targetUser.enabled === false) {
            return redirectOAuthError('/user-login', '账号不存在或已被禁用', secure);
        }
        const existingOwner = findUserByOAuth(registry, provider, profile.id);
        if (existingOwner && existingOwner.username !== bindUsername) {
            return redirectOAuthError('/my-files', `该 ${config.name} 账号已绑定到其他用户`, secure);
        }
        const pendingToken = await createSignedOAuthBindToken(config, {
            provider,
            bindUsername,
            identity: identityRecord,
        });
        const pendingCookie = buildCookie(
            OAUTH_BIND_COOKIE,
            pendingToken,
            Math.floor(OAUTH_BIND_TTL_MS / 1000),
            secure,
            'Strict'
        );
        const sep = returnTo.includes('?') ? '&' : '?';
        return redirectWithCookies(`${returnTo}${sep}oauth_bind_complete=1`, [clearStateCookie, pendingCookie]);
    }

    // 登录模式：已绑定账号直接登录
    const existing = findUserByOAuth(registry, provider, profile.id);
    if (existing) {
        if (existing.enabled === false) {
            return redirectOAuthError('/user-login', '该账号已被禁用，请联系管理员', secure);
        }
        existing.oauth = {
            ...(existing.oauth || {}),
            [provider]: {
                ...identityRecord,
                linkedAt: existing.oauth?.[provider]?.linkedAt || now,
            },
        };
        const loginIp = extractClientIp(request);
        if (loginIp) existing.lastLoginIp = loginIp;
        ensureUserInviteCode(registry, existing.username);
        existing.updatedAt = now;
        registry.users[existing.username] = existing;
        await writeUserRegistry(db, registry);

        const { cookie } = await createSession(env, 'user', existing.username, { homeDir: existing.homeDir });
        return redirectWithCookies(returnTo, [clearStateCookie, cookie]);
    }

    // 首次通过第三方登录 -> 按注册策略创建新账号
    const regMode = registry.settings.registrationMode;
    if (regMode === 'closed') {
        return redirectOAuthError('/user-login', '当前已关闭自助注册，请联系管理员创建账号', secure);
    }

    /** @type {string | null} */
    let invitedBy = null;
    let inviteCounted = false;
    /** @type {import('./userSpace.js').UserRecord | null} */
    let inviterToCredit = null;
    const rawInvite = String(state.inviteCode || '').trim();
    if (rawInvite) {
        const match = findUserByInviteCode(registry, rawInvite);
        if (!match || match.type === 'disabled') {
            return redirectOAuthError('/user-register', '邀请码无效或已停用', secure);
        }
        if (match.type === 'admin') {
            invitedBy = 'admin';
        } else {
            inviterToCredit = match.user;
            invitedBy = match.user.username;
        }
    } else if (regMode === 'invite_only') {
        return redirectOAuthError('/user-register', '当前仅限邀请码注册，请先填写邀请码再使用第三方登录', secure);
    }

    const clientIp = extractClientIp(request);
    const ipGate = await checkAndRecordRegistrationIp({
        db,
        ip: clientIp,
        maxPerDay: registry.settings.maxRegistrationsPerIpPerDay,
    });
    if (!ipGate.allowed) {
        return redirectOAuthError('/user-login', ipGate.error || '当前 IP 今日注册次数已达上限', secure);
    }

    if (inviterToCredit) {
        const normIp = clientIp.toLowerCase();
        const isSameIp = Boolean(normIp) && (
            normIp === String(inviterToCredit.registeredIp || '').trim().toLowerCase()
            || normIp === String(inviterToCredit.lastLoginIp || '').trim().toLowerCase()
        );
        if (!isSameIp) {
            inviterToCredit.referralCount = (Number(inviterToCredit.referralCount) || 0) + 1;
            inviterToCredit.updatedAt = now;
            inviteCounted = true;
        }
    }

    // 跳过专属目录里仍有文件的用户名
    const taken = { ...registry.users };
    let username = buildOAuthUsernameCandidate(profile.username, taken, provider);
    let homeDir = buildDefaultHomeDir(username);
    while (await hasFilesInDir(db, homeDir)) {
        if (taken[username]) {
            return redirectOAuthError('/user-login', '无法分配可用的用户名，请联系管理员', secure);
        }
        taken[username] = /** @type {any} */ (true);
        username = buildOAuthUsernameCandidate(profile.username, taken, provider);
        homeDir = buildDefaultHomeDir(username);
    }
    const conflict = Object.values(registry.users).find(item =>
        item?.homeDir && (isPathInsideDir(homeDir, item.homeDir) || isPathInsideDir(item.homeDir, homeDir))
    );
    if (conflict) {
        return redirectOAuthError('/user-login', '专属目录冲突，请联系管理员', secure);
    }

    /** @type {import('./userSpace.js').UserRecord} */
    const newUser = {
        username,
        displayName: profile.displayName || username,
        passwordHash: '',
        passwordHistory: [],
        homeDir,
        enabled: true,
        invitedBy,
        inviteCounted,
        referralCount: 0,
        registeredIp: clientIp,
        lastLoginIp: clientIp,
        oauth: {
            [provider]: identityRecord,
        },
        createdAt: now,
        updatedAt: now,
    };

    registry.users[username] = newUser;
    ensureUserInviteCode(registry, username);
    await writeUserRegistry(db, registry);
    await ipGate.commit();

    const { cookie } = await createSession(env, 'user', newUser.username, { homeDir: newUser.homeDir });
    const sep = returnTo.includes('?') ? '&' : '?';
    return redirectWithCookies(`${returnTo}${sep}oauth_ok=${encodeURIComponent(`已通过 ${config.name} 创建账号：${username}`)}`, [clearStateCookie, cookie]);
}

/**
 * 同源完成第三方账号绑定（配合 SameSite=Strict user_session 使用）
 * POST /api/user/oauth/bind-complete
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function handleOAuthBindComplete(context) {
    const { request, env } = context;
    const url = new URL(request.url);
    const secure = url.protocol === 'https:';
    const clearBindCookie = buildCookie(OAUTH_BIND_COOKIE, '', 0, secure, 'Strict');

    const jsonReply = (payload, status = 200) => new Response(JSON.stringify(payload), {
        status,
        headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'Set-Cookie': clearBindCookie,
        },
    });

    if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method not allowed. Use POST.' }), {
            status: 405,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
    }

    const currentUsername = normalizeUsername(context.data?.user?.username);
    if (!currentUsername) {
        return jsonReply({ error: 'User login required' }, 401);
    }

    const pendingCookie = readCookie(request, OAUTH_BIND_COOKIE);
    const verified = await verifySignedOAuthBindToken(env, pendingCookie);
    if (!verified.ok || !verified.pending || !verified.config) {
        return jsonReply({ error: '绑定凭证已失效，请重新点击绑定' }, 400);
    }

    if (verified.pending.bindUsername !== currentUsername) {
        return jsonReply({ error: '当前登录账号与发起绑定的账号不一致，请重新绑定' }, 403);
    }

    let db;
    try {
        db = getDatabase(env);
    } catch {
        return jsonReply({ error: '数据库暂不可用，请稍后重试' }, 503);
    }

    const registry = await readUserRegistry(db);
    const result = await commitOAuthBind({
        db,
        registry,
        username: currentUsername,
        provider: verified.pending.provider,
        providerName: verified.config.name,
        identity: verified.pending.identity,
    });
    if (!result.ok || !result.user) {
        return jsonReply({ error: result.error || '绑定失败' }, result.status || 400);
    }

    return jsonReply({
        success: true,
        message: `已成功绑定 ${verified.config.name} 账号`,
        user: toPublicUserInfo(result.user),
    }, 200);
}
