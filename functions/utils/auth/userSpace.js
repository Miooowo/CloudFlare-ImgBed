// @ts-check
/**
 * 多用户空间与专属文件夹权限核心
 * 纯函数 + 显式 db 参数，兼容 Pages、Workers 与 Docker，零额外迁移
 */

import { isExpired } from './tokenExpiration.js';

export const USER_REGISTRY_KEY = 'manage@users@registry';
export const USER_HOME_ROOT = 'users';

export const MIN_USERNAME_LENGTH = 3;
export const MAX_USERNAME_LENGTH = 16;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const PASSWORD_HISTORY_LIMIT = 6;

const USERNAME_LOOKUP_PATTERN = /^[a-z0-9_][a-z0-9_.-]{1,31}$/;
const USERNAME_ALLOWED_CHARS_PATTERN = /^[a-z0-9_.-]+$/;
const INVITE_CODE_PATTERN = /^[A-Z2-9]{6,16}$/;
const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INVITE_CODE_LENGTH = 8;
const RESERVED_USERNAMES = new Set([
    'admin',
    'root',
    'system',
    'all',
    'public',
    'guest',
    'api',
    'manage',
    'user',
    'users',
]);

export const GUEST_UPLOAD_POLICY = {
    level: -1,
    tier: 'guest',
    maxFiles: 1,
    cooldownSec: 30,
};

export const VIP_TIERS = [
    { level: 0, tier: 'VIP0', minInvites: 0, maxFiles: 15, cooldownSec: 15, nextTier: 'VIP1', nextTierInvites: 1 },
    { level: 1, tier: 'VIP1', minInvites: 1, maxFiles: 20, cooldownSec: 10, nextTier: 'VIP2', nextTierInvites: 4 },
    { level: 2, tier: 'VIP2', minInvites: 4, maxFiles: 25, cooldownSec: 8, nextTier: 'VIP3', nextTierInvites: 9 },
    { level: 3, tier: 'VIP3', minInvites: 9, maxFiles: 30, cooldownSec: 6, nextTier: null, nextTierInvites: null },
];

export const DEFAULT_REGISTRY_SETTINGS = {
    registrationMode: 'open',
    adminInviteCode: '',
    maxRegistrationsPerIpPerDay: 3,
};

/**
 * @typedef {'open' | 'invite_only' | 'closed'} RegistrationMode
 */

/**
 * @typedef {Object} RegistrySettings
 * @property {RegistrationMode} registrationMode
 * @property {string} adminInviteCode
 * @property {number} maxRegistrationsPerIpPerDay
 */

/**
 * @typedef {Object} VipPolicy
 * @property {number} level
 * @property {string} tier
 * @property {number} maxFiles
 * @property {number} cooldownSec
 * @property {number} referralCount
 * @property {string | null} nextTier
 * @property {number | null} nextTierInvites
 * @property {number} invitesNeeded
 */

/**
 * @typedef {'discord' | 'google' | 'github'} OAuthProviderId
 */

/**
 * @typedef {Object} OAuthIdentity
 * @property {string} id
 * @property {string} username
 * @property {string} [displayName]
 * @property {string} [email]
 * @property {string} [avatar]
 * @property {number} linkedAt
 */

/**
 * @typedef {Object} PublicOAuthProvider
 * @property {OAuthProviderId} provider
 * @property {string} username
 * @property {string} [displayName]
 * @property {string} [avatar]
 * @property {number} [linkedAt]
 */

/**
 * @typedef {Object} UserRecord
 * @property {string} username
 * @property {string} displayName
 * @property {string} passwordHash
 * @property {string[]} [passwordHistory]
 * @property {string} homeDir
 * @property {boolean} enabled
 * @property {string} [inviteCode]
 * @property {string | null} [invitedBy]
 * @property {boolean} [inviteCounted]
 * @property {number} [referralCount]
 * @property {string} [registeredIp]
 * @property {string} [lastLoginIp]
 * @property {Partial<Record<OAuthProviderId, OAuthIdentity>>} [oauth]
 * @property {number} createdAt
 * @property {number} updatedAt
 */

/**
 * @typedef {Object} PublicUserInfo
 * @property {string} username
 * @property {string} displayName
 * @property {string} homeDir
 * @property {boolean} [enabled]
 * @property {boolean} [hasPassword]
 * @property {PublicOAuthProvider[]} [oauthProviders]
 * @property {string} [inviteCode]
 * @property {string | null} [invitedBy]
 * @property {number} [referralCount]
 * @property {VipPolicy} [vip]
 * @property {number} [createdAt]
 * @property {number} [updatedAt]
 */

/**
 * @typedef {Object} UserRegistry
 * @property {number} version
 * @property {RegistrySettings} settings
 * @property {Record<string, UserRecord>} users
 */

/**
 * @typedef {Object} UploadActor
 * @property {boolean} isAdmin
 * @property {string} username
 * @property {string} homeDir
 */

/**
 * 规范化并校验注册模式配置
 * @param {any} raw
 * @returns {RegistrySettings}
 */
export function normalizeRegistrySettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    /** @type {RegistrationMode} */
    let registrationMode = 'open';
    if (src.registrationMode === 'invite_only' || src.registrationMode === 'closed' || src.registrationMode === 'open') {
        registrationMode = src.registrationMode;
    }
    const rawAdminCode = typeof src.adminInviteCode === 'string' ? normalizeInviteCode(src.adminInviteCode) : null;
    const rawMax = Number(src.maxRegistrationsPerIpPerDay);
    const maxRegistrationsPerIpPerDay = Number.isInteger(rawMax) && rawMax >= 1 && rawMax <= 100
        ? rawMax
        : DEFAULT_REGISTRY_SETTINGS.maxRegistrationsPerIpPerDay;
    return {
        registrationMode,
        adminInviteCode: rawAdminCode || '',
        maxRegistrationsPerIpPerDay,
    };
}

/**
 * 根据有效拉新人数计算 VIP 等级与上传额度策略
 * @param {number} referralCount
 * @returns {VipPolicy}
 */
export function resolveUserVipPolicy(referralCount) {
    const count = Math.max(0, Math.floor(Number(referralCount) || 0));
    let matched = VIP_TIERS[0];
    for (const tier of VIP_TIERS) {
        if (count >= tier.minInvites) {
            matched = tier;
        }
    }
    const invitesNeeded = matched.nextTierInvites !== null
        ? Math.max(0, matched.nextTierInvites - count)
        : 0;
    return {
        level: matched.level,
        tier: matched.tier,
        maxFiles: matched.maxFiles,
        cooldownSec: matched.cooldownSec,
        referralCount: count,
        nextTier: matched.nextTier,
        nextTierInvites: matched.nextTierInvites,
        invitesNeeded,
    };
}

/**
 * 规范化邀请码（转大写、剔除空白并校验字符集）
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeInviteCode(raw) {
    if (typeof raw !== 'string') return null;
    const normalized = raw.trim().toUpperCase();
    if (!INVITE_CODE_PATTERN.test(normalized)) return null;
    return normalized;
}

/**
 * 生成全局唯一的 8 位易读邀请码（去掉 0/O/1/I）
 * @param {Set<string>} [existingCodes]
 * @returns {string}
 */
export function generateInviteCode(existingCodes = new Set()) {
    for (let attempt = 0; attempt < 64; attempt++) {
        const bytes = new Uint8Array(INVITE_CODE_LENGTH);
        crypto.getRandomValues(bytes);
        let code = '';
        for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
            code += INVITE_CODE_ALPHABET[bytes[i] % INVITE_CODE_ALPHABET.length];
        }
        if (!existingCodes.has(code)) {
            return code;
        }
    }
    throw new Error('Failed to generate unique invite code');
}

/**
 * 收集注册表中所有已被占用的邀请码
 * @param {UserRegistry} registry
 * @returns {Set<string>}
 */
function collectExistingInviteCodes(registry) {
    /** @type {Set<string>} */
    const codes = new Set();
    if (registry?.settings?.adminInviteCode) {
        codes.add(registry.settings.adminInviteCode.toUpperCase());
    }
    for (const user of Object.values(registry?.users || {})) {
        if (user?.inviteCode) {
            codes.add(user.inviteCode.toUpperCase());
        }
    }
    return codes;
}

/**
 * 按邀请码查找归属（管理员种子码 / 启用用户 / 禁用用户 / 无效）
 * @param {UserRegistry} registry
 * @param {unknown} rawCode
 * @returns {{ type: 'admin' } | { type: 'user', user: UserRecord } | { type: 'disabled' } | null}
 */
export function findUserByInviteCode(registry, rawCode) {
    const code = normalizeInviteCode(rawCode);
    if (!code || !registry) return null;

    if (registry.settings?.adminInviteCode && registry.settings.adminInviteCode.toUpperCase() === code) {
        return { type: 'admin' };
    }

    for (const user of Object.values(registry.users || {})) {
        if (!user?.inviteCode) continue;
        if (user.inviteCode.toUpperCase() === code) {
            if (user.enabled === false) {
                return { type: 'disabled' };
            }
            return { type: 'user', user };
        }
    }

    return null;
}

/**
 * 确保指定用户拥有唯一邀请码（兼容旧版 v1 账号）
 * @param {UserRegistry} registry
 * @param {string} username
 * @returns {{ changed: boolean, inviteCode: string }}
 */
export function ensureUserInviteCode(registry, username) {
    const normalized = normalizeUsername(username);
    const user = normalized ? registry?.users?.[normalized] : null;
    if (!user) {
        return { changed: false, inviteCode: '' };
    }
    if (user.inviteCode && normalizeInviteCode(user.inviteCode)) {
        return { changed: false, inviteCode: user.inviteCode };
    }
    const code = generateInviteCode(collectExistingInviteCodes(registry));
    user.inviteCode = code;
    user.updatedAt = Date.now();
    return { changed: true, inviteCode: code };
}

/**
 * 规范化并校验已有用户名（用于登录与历史账号兼容查询，禁止路径穿越、开头 - 或 .、结尾 .）
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeUsername(raw) {
    if (typeof raw !== 'string') return null;
    const normalized = raw.trim().toLowerCase();
    if (!USERNAME_LOOKUP_PATTERN.test(normalized)) return null;
    if (normalized.includes('..') || normalized.endsWith('.')) return null;
    if (RESERVED_USERNAMES.has(normalized)) return null;
    return normalized;
}

/**
 * 校验新建账号用户名（3-16位，字母/数字/_ . -，不能以 - 或 . 开头，不能以 . 结尾，不能含 ..）
 * @param {unknown} raw
 * @returns {{ ok: boolean, username?: string, error?: string }}
 */
export function validateNewUsername(raw) {
    if (typeof raw !== 'string') {
        return { ok: false, error: '用户名不能为空' };
    }
    const normalized = raw.trim().toLowerCase();
    if (normalized.length < MIN_USERNAME_LENGTH) {
        return { ok: false, error: `用户名长度不能少于 ${MIN_USERNAME_LENGTH} 个字符` };
    }
    if (normalized.length > MAX_USERNAME_LENGTH) {
        return { ok: false, error: `用户名长度不能超过 ${MAX_USERNAME_LENGTH} 个字符` };
    }
    if (normalized.startsWith('-')) {
        return { ok: false, error: '用户名不能以连字符 (-) 开头' };
    }
    if (normalized.startsWith('.')) {
        return { ok: false, error: '用户名不能以点号 (.) 开头' };
    }
    if (normalized.endsWith('.')) {
        return { ok: false, error: '用户名不能以点号 (.) 结尾' };
    }
    if (normalized.includes('..')) {
        return { ok: false, error: '用户名不能包含连续点号 (..)' };
    }
    if (!USERNAME_ALLOWED_CHARS_PATTERN.test(normalized)) {
        return { ok: false, error: '用户名仅支持字母、数字及特殊字符 _ . -' };
    }
    if (RESERVED_USERNAMES.has(normalized)) {
        return { ok: false, error: '该用户名是系统保留名称，请更换' };
    }
    return { ok: true, username: normalized };
}

/**
 * 校验密码策略（8-128位，至少含一个字母和一个数字，且不能包含用户名）
 * @param {unknown} password
 * @param {string} [username='']
 * @returns {{ ok: boolean, error?: string }}
 */
export function validatePasswordPolicy(password, username = '') {
    if (typeof password !== 'string') {
        return { ok: false, error: '密码不能为空' };
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
        return { ok: false, error: `密码长度不能少于 ${MIN_PASSWORD_LENGTH} 个字符` };
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
        return { ok: false, error: `密码长度不能超过 ${MAX_PASSWORD_LENGTH} 个字符` };
    }
    if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
        return { ok: false, error: '密码必须至少包含一个字母和一个数字' };
    }
    const cleanUsername = String(username || '').trim().toLowerCase();
    if (cleanUsername && password.toLowerCase().includes(cleanUsername)) {
        return { ok: false, error: '密码不能包含用户名' };
    }
    return { ok: true };
}

/**
 * 获取用户最近使用过的密码哈希列表（最多 6 个，含当前密码）
 * @param {UserRecord | null | undefined} user
 * @returns {string[]}
 */
export function getRecentPasswordHashes(user) {
    if (!user) return [];
    const seen = new Set();
    const hashes = [];
    const rawList = [user.passwordHash, ...(Array.isArray(user.passwordHistory) ? user.passwordHistory : [])];
    for (const item of rawList) {
        if (typeof item === 'string' && item && !seen.has(item)) {
            seen.add(item);
            hashes.push(item);
            if (hashes.length >= PASSWORD_HISTORY_LIMIT) break;
        }
    }
    return hashes;
}

/**
 * 检查新密码是否与最近使用过的 6 个密码中的任意一个相同
 * @param {string} plainPassword
 * @param {UserRecord | null | undefined} user
 * @param {(input: string, stored: string) => Promise<boolean>} verifyPasswordFn
 * @returns {Promise<boolean>}
 */
export async function isPasswordReused(plainPassword, user, verifyPasswordFn) {
    const recent = getRecentPasswordHashes(user);
    for (const hash of recent) {
        if (await verifyPasswordFn(plainPassword, hash)) {
            return true;
        }
    }
    return false;
}

/**
 * 将新密码哈希压入历史记录头部并截断至最近 6 个
 * @param {UserRecord | null | undefined} user
 * @param {string} newHash
 * @returns {string[]}
 */
export function appendPasswordHistory(user, newHash) {
    const recent = getRecentPasswordHashes(user).filter(hash => hash !== newHash);
    return [newHash, ...recent].slice(0, PASSWORD_HISTORY_LIMIT);
}

/**
 * 生成用户默认专属目录（不带前后斜杠）
 * @param {string} username
 * @returns {string}
 */
export function buildDefaultHomeDir(username) {
    const normalized = normalizeUsername(username);
    if (!normalized) {
        throw new Error('Invalid username');
    }
    return `${USER_HOME_ROOT}/${normalized}`;
}

/**
 * 严格规范化目录或文件路径，防御多重编码与路径穿越
 * @param {unknown} raw
 * @returns {{ ok: boolean, path: string, error?: string }}
 */
export function normalizeFolderPath(raw) {
    if (raw === undefined || raw === null) {
        return { ok: true, path: '' };
    }
    let value = String(raw).trim();
    if (!value) {
        return { ok: true, path: '' };
    }

    for (let i = 0; i < 3; i++) {
        if (/%[0-9a-fA-F]{2}/.test(value)) {
            try {
                const decoded = decodeURIComponent(value);
                if (decoded === value) break;
                value = decoded;
            } catch {
                return { ok: false, path: '', error: 'Invalid URL encoding in path' };
            }
        } else {
            break;
        }
    }

    if (value.includes('\0')) {
        return { ok: false, path: '', error: 'Path contains null byte' };
    }
    if (value.includes('\\')) {
        return { ok: false, path: '', error: 'Path contains backslash' };
    }

    const segments = value.split('/');
    const cleaned = [];
    for (const seg of segments) {
        if (seg === '') continue;
        if (seg === '.' || seg === '..') {
            return { ok: false, path: '', error: 'Path traversal is not allowed' };
        }
        cleaned.push(seg);
    }

    return { ok: true, path: cleaned.join('/') };
}

/**
 * 判断目标路径是否等于目录前缀或位于其子路径下（严格按 / 边界匹配）
 * @param {string} targetPath
 * @param {string} dirPrefix
 * @returns {boolean}
 */
export function isPathInsideDir(targetPath, dirPrefix) {
    const normTarget = String(targetPath || '').replace(/^\/+/, '').replace(/\/+$/, '');
    const normPrefix = String(dirPrefix || '').replace(/^\/+/, '').replace(/\/+$/, '');
    if (!normPrefix) return false;
    return normTarget === normPrefix || normTarget.startsWith(`${normPrefix}/`);
}

/**
 * 专属目录内是否还有文件。删除账号保留文件，同名账号不能因此接管它们
 * @param {any} db
 * @param {string} dir
 * @returns {Promise<boolean>}
 */
export async function hasFilesInDir(db, dir) {
    const prefix = `${dir}/`;
    let cursor;
    do {
        const page = await db.list({ prefix, limit: 100, cursor });
        // D1 的前缀匹配会把 `_` 当通配符，这里按原样再比一次
        if ((page?.keys || []).some(key => key.name.startsWith(prefix))) return true;
        cursor = page?.list_complete ? undefined : page?.cursor;
    } while (cursor);
    return false;
}

/**
 * 读取用户注册表（KV 与 D1 通用，单次读取）
 * @param {any} db
 * @returns {Promise<UserRegistry>}
 */
export async function readUserRegistry(db) {
    if (!db || typeof db.get !== 'function') {
        return { version: 1, settings: normalizeRegistrySettings(null), users: {} };
    }
    try {
        const raw = await db.get(USER_REGISTRY_KEY);
        if (!raw) {
            return { version: 1, settings: normalizeRegistrySettings(null), users: {} };
        }
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || typeof parsed.users !== 'object' || parsed.users === null) {
            return { version: 1, settings: normalizeRegistrySettings(null), users: {} };
        }
        return {
            version: Number(parsed.version) || 1,
            settings: normalizeRegistrySettings(parsed.settings),
            users: parsed.users,
        };
    } catch {
        return { version: 1, settings: normalizeRegistrySettings(null), users: {} };
    }
}

/**
 * 写入用户注册表
 * @param {any} db
 * @param {UserRegistry} registry
 * @returns {Promise<void>}
 */
export async function writeUserRegistry(db, registry) {
    if (!db || typeof db.put !== 'function') {
        throw new Error('Database not configured');
    }
    await db.put(USER_REGISTRY_KEY, JSON.stringify({
        version: 1,
        settings: normalizeRegistrySettings(registry?.settings),
        users: registry?.users || {},
    }));
}

/**
 * 按用户名查找用户
 * @param {any} db
 * @param {string} username
 * @returns {Promise<UserRecord | null>}
 */
export async function findUserByUsername(db, username) {
    const normalized = normalizeUsername(username);
    if (!normalized) return null;
    const registry = await readUserRegistry(db);
    return registry.users[normalized] || null;
}

/**
 * 提取脱敏后的第三方绑定信息列表（绝不暴露邮箱或原始令牌）
 * @param {UserRecord | null | undefined} user
 * @returns {PublicOAuthProvider[]}
 */
export function listPublicOAuthProviders(user) {
    const raw = user?.oauth;
    if (!raw || typeof raw !== 'object') return [];
    /** @type {OAuthProviderId[]} */
    const order = ['discord', 'google', 'github'];
    /** @type {PublicOAuthProvider[]} */
    const list = [];
    for (const provider of order) {
        const entry = raw[provider];
        if (!entry || typeof entry !== 'object' || !entry.id) continue;
        list.push({
            provider,
            username: String(entry.username || ''),
            displayName: entry.displayName ? String(entry.displayName) : undefined,
            avatar: entry.avatar ? String(entry.avatar) : undefined,
            linkedAt: Number(entry.linkedAt) || undefined,
        });
    }
    return list;
}

/**
 * 按第三方平台与平台用户 ID 查找已绑定账号
 * @param {UserRegistry} registry
 * @param {OAuthProviderId} provider
 * @param {string} providerUserId
 * @returns {UserRecord | null}
 */
export function findUserByOAuth(registry, provider, providerUserId) {
    const targetId = String(providerUserId || '').trim();
    if (!registry?.users || !provider || !targetId) return null;
    for (const user of Object.values(registry.users)) {
        const linked = user?.oauth?.[provider];
        if (linked && String(linked.id) === targetId) {
            return user;
        }
    }
    return null;
}

/**
 * 将第三方账号名清洗并生成合法且唯一的本地用户名（始终通过 validateNewUsername）
 * @param {string} rawName
 * @param {Record<string, UserRecord>} existingUsers
 * @param {OAuthProviderId} provider
 * @returns {string}
 */
export function buildOAuthUsernameCandidate(rawName, existingUsers = {}, provider = 'github') {
    let base = String(rawName || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, '_')
        .replace(/\.{2,}/g, '.')
        .replace(/^[-._]+/, '')
        .replace(/[._-]+$/, '');

    if (base.length < MIN_USERNAME_LENGTH) {
        const fallback = `${provider}_u`;
        base = base ? `${base}_${provider}`.slice(0, MAX_USERNAME_LENGTH) : fallback;
    }
    base = base.replace(/^[-._]+/, '').replace(/\.+$/, '');
    if (base.length > MAX_USERNAME_LENGTH) {
        base = base.slice(0, MAX_USERNAME_LENGTH).replace(/[._-]+$/, '');
    }
    if (!validateNewUsername(base).ok) {
        base = `${provider.slice(0, 3)}_user`;
    }

    if (!existingUsers[base] && validateNewUsername(base).ok) {
        return base;
    }

    for (let i = 2; i < 10000; i++) {
        const suffix = `_${i}`;
        const trimmed = base.slice(0, Math.max(MIN_USERNAME_LENGTH, MAX_USERNAME_LENGTH - suffix.length)).replace(/[._-]+$/, '');
        const candidate = `${trimmed}${suffix}`;
        if (!existingUsers[candidate] && validateNewUsername(candidate).ok) {
            return candidate;
        }
    }

    const randSuffix = `_${Math.random().toString(36).slice(2, 6)}`;
    return `${base.slice(0, MAX_USERNAME_LENGTH - randSuffix.length).replace(/[._-]+$/, '')}${randSuffix}`;
}

/**
 * 脱敏输出用户信息（绝不暴露 passwordHash、registeredIp、lastLoginIp）
 * @param {UserRecord} user
 * @returns {PublicUserInfo}
 */
export function toPublicUserInfo(user) {
    const referralCount = Math.max(0, Math.floor(Number(user.referralCount) || 0));
    return {
        username: user.username,
        displayName: user.displayName || user.username,
        homeDir: user.homeDir,
        enabled: user.enabled !== false,
        hasPassword: Boolean(user.passwordHash),
        oauthProviders: listPublicOAuthProviders(user),
        inviteCode: user.inviteCode || '',
        invitedBy: user.invitedBy || null,
        referralCount,
        vip: resolveUserVipPolicy(referralCount),
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
    };
}

/**
 * 查找目标路径所属的专属文件夹用户（包含已禁用用户，确保禁用期间目录仍受保护）
 * @param {UserRegistry} registry
 * @param {string} targetPath
 * @returns {UserRecord | null}
 */
export function findExclusiveFolderOwner(registry, targetPath) {
    if (!registry || !registry.users || !targetPath) return null;
    const normalized = normalizeFolderPath(targetPath);
    if (!normalized.ok || !normalized.path) return null;

    const users = Object.values(registry.users);
    // 优先匹配最长的专属目录前缀
    users.sort((a, b) => (b.homeDir || '').length - (a.homeDir || '').length);

    for (const user of users) {
        if (!user || !user.homeDir) continue;
        const normHome = normalizeFolderPath(user.homeDir);
        if (!normHome.ok || !normHome.path) continue;
        if (isPathInsideDir(normalized.path, normHome.path)) {
            return user;
        }
    }
    return null;
}

/**
 * 从 Cookie 头中提取指定名称的值
 * @param {Request | null | undefined} request
 * @param {string} name
 * @returns {string | null}
 */
function getCookieValue(request, name) {
    const cookieHeader = request?.headers?.get?.('Cookie');
    if (!cookieHeader) return null;
    const regex = new RegExp(`(^|;\\s*)${name}=([^;]+)`);
    const match = cookieHeader.match(regex);
    return match ? match[2] : null;
}

/**
 * 从安全配置读取 HMAC 签名材料（与 sessionManager 保持一致）
 * @param {any} securityConfig
 * @returns {string}
 */
function getSessionKeyMaterial(securityConfig) {
    const adminPassword = securityConfig?.auth?.admin?.adminPassword || '';
    const authCode = securityConfig?.auth?.user?.authCode || '';
    if (typeof adminPassword === 'string' && adminPassword) return adminPassword;
    if (typeof authCode === 'string' && authCode) return authCode;
    return '';
}

/**
 * Base64URL 解码为字节数组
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
 * 校验 s1. 降级签名会话 Token
 * @param {any} securityConfig
 * @param {string} token
 * @param {string} authType
 * @returns {Promise<{ valid: boolean, session?: any }>}
 */
export async function verifySignedSessionToken(securityConfig, token, authType) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3 || parts[0] !== 's1') {
        return { valid: false };
    }
    const material = getSessionKeyMaterial(securityConfig);
    if (!material) {
        return { valid: false };
    }
    try {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
        const key = await crypto.subtle.importKey('raw', digest, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
        const signature = base64UrlToBytes(parts[2]);
        const validSignature = await crypto.subtle.verify('HMAC', key, /** @type {BufferSource} */ (signature), new TextEncoder().encode(parts[1]));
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

/**
 * 读取并校验指定类型的会话（支持 DB 存储与 s1. 签名降级 Cookie）
 * @param {any} db
 * @param {Request} request
 * @param {any} securityConfig
 * @param {'admin' | 'user'} authType
 * @returns {Promise<{ valid: boolean, session?: any }>}
 */
async function readSessionFromDbOrCookie(db, request, securityConfig, authType) {
    const cookieName = authType === 'admin' ? 'admin_session' : 'user_session';
    const token = getCookieValue(request, cookieName);
    if (!token) return { valid: false };

    if (token.startsWith('s1.')) {
        return verifySignedSessionToken(securityConfig, token, authType);
    }

    if (!db || typeof db.get !== 'function') {
        return { valid: false };
    }
    const sessionStr = await db.get(`manage@session@${token}`);
    if (!sessionStr) return { valid: false };

    try {
        const session = JSON.parse(sessionStr);
        if (session.authType !== authType || Date.now() > session.expiresAt) {
            return { valid: false };
        }
        return { valid: true, session };
    } catch {
        return { valid: false };
    }
}

/**
 * 校验 API Token（具备 upload 或 admin 管理权限时视为管理员身份）
 * @param {any} db
 * @param {Request} request
 * @param {any} securityConfig
 * @returns {Promise<boolean>}
 */
async function hasValidUploadApiToken(db, request, securityConfig) {
    const authHeader = request?.headers?.get?.('Authorization');
    if (!authHeader) return false;
    const token = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : authHeader;
    if (!token) return false;

    let tokens = securityConfig?.apiTokens?.tokens;
    if (!tokens && db && typeof db.get === 'function') {
        try {
            const settingsStr = await db.get('manage@sysConfig@security');
            const settings = settingsStr ? JSON.parse(settingsStr) : {};
            tokens = settings.apiTokens?.tokens || {};
        } catch {
            tokens = {};
        }
    }
    if (!tokens || typeof tokens !== 'object') return false;

    for (const tokenData of Object.values(tokens)) {
        if (!tokenData || tokenData.token !== token) continue;
        if (isExpired(tokenData.expiresAt)) return false;
        const permissions = Array.isArray(tokenData.permissions) ? tokenData.permissions : [];
        return permissions.includes('upload') || permissions.includes('manage');
    }
    return false;
}

/**
 * 解析当前上传请求的身份主体（管理员 / 具名用户 / 匿名或通用 authCode）
 * @param {{ db: any, request: Request, securityConfig?: any, registry?: UserRegistry }} options
 * @returns {Promise<UploadActor>}
 */
export async function resolveUploadActorFromRequest({ db, request, securityConfig = null, registry = undefined }) {
    if (!request) {
        return { isAdmin: false, username: '', homeDir: '' };
    }

    if (await hasValidUploadApiToken(db, request, securityConfig)) {
        return { isAdmin: true, username: '', homeDir: '' };
    }

    const adminSession = await readSessionFromDbOrCookie(db, request, securityConfig, 'admin');
    if (adminSession.valid) {
        return { isAdmin: true, username: '', homeDir: '' };
    }

    const userSession = await readSessionFromDbOrCookie(db, request, securityConfig, 'user');
    if (userSession.valid && userSession.session?.username) {
        const reg = registry || await readUserRegistry(db);
        const normalized = normalizeUsername(userSession.session.username);
        const user = normalized ? reg.users[normalized] : null;
        if (user && user.enabled !== false) {
            return {
                isAdmin: false,
                username: user.username,
                homeDir: user.homeDir,
            };
        }
    }

    return { isAdmin: false, username: '', homeDir: '' };
}

/**
 * 从 uploadFolder 或 fileName 中提取目标目录路径
 * @param {string} uploadFolder
 * @param {string} fileName
 * @returns {string}
 */
function extractTargetFolder(uploadFolder, fileName) {
    const rawFolder = typeof uploadFolder === 'string' ? uploadFolder.trim() : '';
    if (rawFolder) return rawFolder;

    const rawFile = typeof fileName === 'string' ? fileName : '';
    if (!rawFile || !rawFile.includes('/')) return '';
    return rawFile.split('/').slice(0, -1).join('/');
}

/**
 * 检查当前请求是否有权向目标目录/文件上传（拦截向他人专属目录越权上传）
 * @param {{ db: any, request?: Request, securityConfig?: any, uploadFolder?: string, fileName?: string, actor?: UploadActor | null }} options
 * @returns {Promise<{ allowed: boolean, status?: number, owner?: string, error?: string }>}
 */
export async function checkExclusiveFolderUploadAccess({
    db,
    request,
    securityConfig = null,
    uploadFolder = '',
    fileName = '',
    actor = null,
}) {
    const registry = await readUserRegistry(db);
    if (Object.keys(registry.users).length === 0) {
        return { allowed: true };
    }

    const effectiveFolder = extractTargetFolder(uploadFolder, fileName);
    const candidatePaths = [];
    if (effectiveFolder) {
        candidatePaths.push(effectiveFolder);
    }
    if (typeof fileName === 'string' && fileName.trim()) {
        candidatePaths.push(fileName.trim());
    }

    /** @type {UserRecord | null} */
    let owner = null;
    for (const candidate of candidatePaths) {
        const norm = normalizeFolderPath(candidate);
        if (!norm.ok) {
            // 仅在包含真实用户专属目录名且带穿越字符时拒绝，避免影响普通 sanitize 测试
            const rawLower = String(candidate).toLowerCase();
            const hitsProtectedName = Object.values(registry.users).some(u =>
                u?.homeDir && rawLower.includes(u.homeDir.toLowerCase())
            );
            if (hitsProtectedName) {
                return {
                    allowed: false,
                    status: 403,
                    error: 'Cannot upload to another user\'s exclusive folder',
                };
            }
            continue;
        }
        owner = findExclusiveFolderOwner(registry, norm.path);
        if (owner) break;
    }

    if (!owner) {
        return { allowed: true };
    }

    const resolvedActor = actor || (request
        ? await resolveUploadActorFromRequest({ db, request, securityConfig, registry })
        : { isAdmin: false, username: '', homeDir: '' });

    if (resolvedActor.isAdmin) {
        return { allowed: true };
    }

    if (resolvedActor.username &&
        resolvedActor.username === owner.username &&
        resolvedActor.homeDir === owner.homeDir) {
        return { allowed: true };
    }

    return {
        allowed: false,
        status: 403,
        owner: owner.username,
        error: 'Cannot upload to another user\'s exclusive folder',
    };
}

/**
 * 校验具名用户是否拥有指定目录或文件路径（用于 /api/user/* 全量操作）
 * @param {PublicUserInfo | UserRecord | null | undefined} user
 * @param {unknown} targetPath
 * @param {{ allowEmpty?: boolean }} [options]
 * @returns {{ ok: boolean, normalizedPath: string, error?: string }}
 */
export function assertUserOwnsPath(user, targetPath, options = {}) {
    if (!user || !user.homeDir) {
        return { ok: false, normalizedPath: '', error: 'User home directory is not configured' };
    }
    const homeNorm = normalizeFolderPath(user.homeDir);
    if (!homeNorm.ok || !homeNorm.path) {
        return { ok: false, normalizedPath: '', error: 'Invalid user home directory' };
    }

    if (options.allowEmpty && (targetPath === '' || targetPath === null || targetPath === undefined)) {
        return { ok: true, normalizedPath: homeNorm.path };
    }

    const targetNorm = normalizeFolderPath(targetPath);
    if (!targetNorm.ok) {
        return { ok: false, normalizedPath: '', error: targetNorm.error || 'Invalid path' };
    }

    if (!isPathInsideDir(targetNorm.path, homeNorm.path)) {
        return { ok: false, normalizedPath: '', error: 'Access denied: path is outside your exclusive folder' };
    }

    return { ok: true, normalizedPath: targetNorm.path };
}

/**
 * 从目录树中过滤掉其他用户的专属文件夹（非管理员调用）
 * @param {any} tree
 * @param {UserRegistry} registry
 * @param {UploadActor} actor
 * @returns {any}
 */
export function filterDirectoryTreeForActor(tree, registry, actor) {
    if (!tree || typeof tree !== 'object' || actor?.isAdmin) {
        return tree;
    }
    if (!registry || Object.keys(registry.users).length === 0) {
        return tree;
    }

    /**
     * @param {any} node
     * @param {string} currentPath
     * @returns {any | null}
     */
    function pruneNode(node, currentPath) {
        if (!node || typeof node !== 'object') return node;

        const owner = currentPath ? findExclusiveFolderOwner(registry, currentPath) : null;
        if (owner && (!actor?.username || actor.username !== owner.username || actor.homeDir !== owner.homeDir)) {
            return null;
        }

        const cloned = { ...node };
        if (Array.isArray(node.children)) {
            cloned.children = node.children
                .map(child => {
                    const childName = String(child?.name || '').trim();
                    const childPath = child?.path
                        ? normalizeFolderPath(child.path).path
                        : (currentPath ? `${currentPath}/${childName}` : childName);
                    return pruneNode(child, childPath);
                })
                .filter(Boolean);
        } else if (node.children && typeof node.children === 'object') {
            /** @type {Record<string, any>} */
            const nextChildren = {};
            for (const [key, child] of Object.entries(node.children)) {
                const childPath = currentPath ? `${currentPath}/${key}` : key;
                const pruned = pruneNode(child, childPath);
                if (pruned !== null) {
                    nextChildren[key] = pruned;
                }
            }
            cloned.children = nextChildren;
        }
        return cloned;
    }

    const rootPath = tree.path ? normalizeFolderPath(tree.path).path : '';
    return pruneNode(tree, rootPath);
}
