// @ts-check
/**
 * 上传额度池、冷却时间与自助注册同 IP 频控核心
 * 纯函数 + 显式 db 参数，兼容 KV 与 D1（均以 manage@ratelimit@ 键存储）
 */

import {
    GUEST_UPLOAD_POLICY,
    normalizeUsername,
    readUserRegistry,
    resolveUploadActorFromRequest,
    resolveUserVipPolicy,
} from './userSpace.js';

const UPLOAD_QUOTA_PREFIX = 'manage@ratelimit@upload@';
const REGISTER_RATE_PREFIX = 'manage@ratelimit@register@';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * @typedef {Object} UploadPolicy
 * @property {boolean} exempt
 * @property {string} tier
 * @property {number} level
 * @property {number | null} maxFiles
 * @property {number} cooldownSec
 * @property {number} [referralCount]
 * @property {string | null} [nextTier]
 * @property {number | null} [nextTierInvites]
 * @property {number} [invitesNeeded]
 */

/**
 * @typedef {Object} UploadQuotaStatus
 * @property {boolean} exempt
 * @property {string} tier
 * @property {number} level
 * @property {number | null} maxFiles
 * @property {number | null} remaining
 * @property {number} cooldownSec
 * @property {number} cooldownUntil
 * @property {number} retryAfterSec
 */

/**
 * @typedef {Object} UploadQuotaConsumeResult
 * @property {boolean} allowed
 * @property {boolean} [exempt]
 * @property {boolean} [skipped]
 * @property {number} [status]
 * @property {string} [code]
 * @property {string} [error]
 * @property {string} tier
 * @property {number} level
 * @property {number | null} maxFiles
 * @property {number | null} remaining
 * @property {number} cooldownSec
 * @property {number} cooldownUntil
 * @property {number} retryAfterSec
 */

/**
 * 从请求头提取客户端 IP（兼容 Pages、Workers 与 Docker 反代头）
 * @param {Request | null | undefined} request
 * @returns {string}
 */
export function extractClientIp(request) {
    const raw = request?.headers?.get?.('cf-connecting-ip')
        || request?.headers?.get?.('x-real-ip')
        || request?.headers?.get?.('x-forwarded-for')
        || request?.headers?.get?.('true-client-ip')
        || request?.headers?.get?.('x-client-ip')
        || '';
    if (!raw) return '';
    return raw.split(',')[0].trim();
}

/**
 * @param {string} raw
 * @returns {string}
 */
function sanitizeKeyPart(raw) {
    return String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._:-]/g, '_')
        .slice(0, 96);
}

/**
 * 解析当前身份对应的上传策略
 * @param {{ actor?: import('./userSpace.js').UploadActor | null, userRecord?: import('./userSpace.js').UserRecord | null }} options
 * @returns {UploadPolicy}
 */
export function resolveUploadPolicyForActor({ actor = null, userRecord = null } = {}) {
    if (actor?.isAdmin) {
        return {
            exempt: true,
            tier: 'admin',
            level: 99,
            maxFiles: null,
            cooldownSec: 0,
        };
    }

    if (actor?.username && userRecord && userRecord.enabled !== false) {
        const vip = resolveUserVipPolicy(userRecord.referralCount || 0);
        return {
            exempt: false,
            ...vip,
        };
    }

    return {
        exempt: false,
        tier: GUEST_UPLOAD_POLICY.tier,
        level: GUEST_UPLOAD_POLICY.level,
        maxFiles: GUEST_UPLOAD_POLICY.maxFiles,
        cooldownSec: GUEST_UPLOAD_POLICY.cooldownSec,
    };
}

/**
 * 计算上传额度存储键；访客且无 IP 时返回 null（避免污染旧单元测试）
 * @param {{ actor?: import('./userSpace.js').UploadActor | null, uploadIp?: string }} options
 * @returns {string | null}
 */
export function buildUploadQuotaKey({ actor = null, uploadIp = '' } = {}) {
    if (actor?.isAdmin) return null;
    if (actor?.username) {
        const normalized = normalizeUsername(actor.username);
        if (normalized) {
            return `${UPLOAD_QUOTA_PREFIX}user@${normalized}`;
        }
    }
    const cleanIp = sanitizeKeyPart(uploadIp);
    if (!cleanIp) return null;
    return `${UPLOAD_QUOTA_PREFIX}guest@${cleanIp}`;
}

/**
 * 从存储状态与当前时间计算剩余额度和冷却倒计时
 * @param {any} rawState
 * @param {UploadPolicy} policy
 * @param {number} now
 * @returns {UploadQuotaStatus}
 */
function evaluateQuotaState(rawState, policy, now) {
    if (policy.exempt || policy.maxFiles === null) {
        return {
            exempt: true,
            tier: policy.tier,
            level: policy.level,
            maxFiles: null,
            remaining: null,
            cooldownSec: 0,
            cooldownUntil: 0,
            retryAfterSec: 0,
        };
    }

    const maxFiles = policy.maxFiles;
    const cooldownMs = policy.cooldownSec * 1000;

    if (!rawState || typeof rawState !== 'object') {
        return {
            exempt: false,
            tier: policy.tier,
            level: policy.level,
            maxFiles,
            remaining: maxFiles,
            cooldownSec: policy.cooldownSec,
            cooldownUntil: 0,
            retryAfterSec: 0,
        };
    }

    const cooldownUntil = Number(rawState.cooldownUntil) || 0;
    if (cooldownUntil > now) {
        return {
            exempt: false,
            tier: policy.tier,
            level: policy.level,
            maxFiles,
            remaining: 0,
            cooldownSec: policy.cooldownSec,
            cooldownUntil,
            retryAfterSec: Math.max(1, Math.ceil((cooldownUntil - now) / 1000)),
        };
    }

    const lastUploadAt = Number(rawState.lastUploadAt) || 0;
    const cooldownCompleted = cooldownUntil > 0 && now >= cooldownUntil;
    const idleReset = lastUploadAt > 0 && (now - lastUploadAt) >= cooldownMs;
    if (cooldownCompleted || idleReset) {
        return {
            exempt: false,
            tier: policy.tier,
            level: policy.level,
            maxFiles,
            remaining: maxFiles,
            cooldownSec: policy.cooldownSec,
            cooldownUntil: 0,
            retryAfterSec: 0,
        };
    }

    const prevMax = Number(rawState.maxFiles) || 0;
    let remaining = Number.isFinite(Number(rawState.remaining)) ? Number(rawState.remaining) : maxFiles;
    if (maxFiles > prevMax && prevMax > 0) {
        remaining = Math.min(maxFiles, remaining + (maxFiles - prevMax));
    }
    remaining = Math.max(0, Math.min(maxFiles, remaining));

    return {
        exempt: false,
        tier: policy.tier,
        level: policy.level,
        maxFiles,
        remaining,
        cooldownSec: policy.cooldownSec,
        cooldownUntil: 0,
        retryAfterSec: 0,
    };
}

/**
 * 读取当前上传额度状态（不扣减额度）
 * @param {{ db: any, actor?: import('./userSpace.js').UploadActor | null, userRecord?: import('./userSpace.js').UserRecord | null, uploadIp?: string, now?: number }} options
 * @returns {Promise<UploadQuotaStatus>}
 */
export async function getUploadQuotaStatus({
    db,
    actor = null,
    userRecord = null,
    uploadIp = '',
    now = Date.now(),
}) {
    const policy = resolveUploadPolicyForActor({ actor, userRecord });
    if (policy.exempt) {
        return evaluateQuotaState(null, policy, now);
    }

    const key = buildUploadQuotaKey({ actor, uploadIp });
    if (!key || !db || typeof db.get !== 'function') {
        return evaluateQuotaState(null, policy, now);
    }

    try {
        const raw = await db.get(key);
        const parsed = raw ? JSON.parse(raw) : null;
        return evaluateQuotaState(parsed, policy, now);
    } catch {
        return evaluateQuotaState(null, policy, now);
    }
}

/**
 * 校验并扣减 1 次上传额度；满额归零后立即进入冷却期
 * @param {{ db: any, request?: Request, securityConfig?: any, uploadIp?: string, actor?: import('./userSpace.js').UploadActor | null, now?: number }} options
 * @returns {Promise<UploadQuotaConsumeResult>}
 */
export async function checkAndConsumeUploadQuota({
    db,
    request,
    securityConfig = null,
    uploadIp = '',
    actor = null,
    now = Date.now(),
}) {
    const registry = await readUserRegistry(db);
    const resolvedActor = actor || (request
        ? await resolveUploadActorFromRequest({ db, request, securityConfig, registry })
        : { isAdmin: false, username: '', homeDir: '' });

    if (resolvedActor.isAdmin) {
        return {
            allowed: true,
            exempt: true,
            tier: 'admin',
            level: 99,
            maxFiles: null,
            remaining: null,
            cooldownSec: 0,
            cooldownUntil: 0,
            retryAfterSec: 0,
        };
    }

    const userRecord = resolvedActor.username
        ? registry.users[normalizeUsername(resolvedActor.username) || ''] || null
        : null;
    const policy = resolveUploadPolicyForActor({ actor: resolvedActor, userRecord });
    const key = buildUploadQuotaKey({ actor: resolvedActor, uploadIp });

    if (!key) {
        return {
            allowed: true,
            skipped: true,
            tier: policy.tier,
            level: policy.level,
            maxFiles: policy.maxFiles,
            remaining: policy.maxFiles,
            cooldownSec: policy.cooldownSec,
            cooldownUntil: 0,
            retryAfterSec: 0,
        };
    }

    let rawState = null;
    if (db && typeof db.get === 'function') {
        try {
            const raw = await db.get(key);
            rawState = raw ? JSON.parse(raw) : null;
        } catch {
            rawState = null;
        }
    }

    const current = evaluateQuotaState(rawState, policy, now);
    if (current.retryAfterSec > 0) {
        return {
            allowed: false,
            status: 429,
            code: 'UPLOAD_COOLDOWN',
            error: `上传冷却中，请 ${current.retryAfterSec} 秒后再试`,
            tier: current.tier,
            level: current.level,
            maxFiles: current.maxFiles,
            remaining: 0,
            cooldownSec: current.cooldownSec,
            cooldownUntil: current.cooldownUntil,
            retryAfterSec: current.retryAfterSec,
        };
    }

    const currentRemaining = current.remaining ?? policy.maxFiles ?? 1;
    const nextRemaining = Math.max(0, currentRemaining - 1);
    const cooldownUntil = nextRemaining === 0 ? now + policy.cooldownSec * 1000 : 0;

    if (db && typeof db.put === 'function') {
        try {
            await db.put(key, JSON.stringify({
                remaining: nextRemaining,
                maxFiles: policy.maxFiles,
                cooldownSec: policy.cooldownSec,
                cooldownUntil,
                lastUploadAt: now,
            }), {
                expirationTtl: Math.max(policy.cooldownSec * 4, 300),
            });
        } catch (error) {
            // KV 当日写额度耗尽等异常不应直接弄崩正常上传
            console.warn('Failed to persist upload quota state:', error);
        }
    }

    return {
        allowed: true,
        tier: policy.tier,
        level: policy.level,
        maxFiles: policy.maxFiles,
        remaining: nextRemaining,
        cooldownSec: policy.cooldownSec,
        cooldownUntil,
        retryAfterSec: cooldownUntil ? policy.cooldownSec : 0,
    };
}

/**
 * 构建 429 冷却响应（含 Retry-After 响应头）
 * @param {UploadQuotaConsumeResult} quotaResult
 * @param {(body: string, options?: any) => Response} [createResponseFn]
 * @returns {Response}
 */
export function buildCooldownResponse(quotaResult, createResponseFn = undefined) {
    const retryAfter = Math.max(1, Number(quotaResult?.retryAfterSec) || 1);
    const body = JSON.stringify({
        code: 'UPLOAD_COOLDOWN',
        error: quotaResult?.error || `上传冷却中，请 ${retryAfter} 秒后再试`,
        tier: quotaResult?.tier,
        maxFiles: quotaResult?.maxFiles,
        remaining: 0,
        cooldownSec: quotaResult?.cooldownSec,
        cooldownUntil: quotaResult?.cooldownUntil,
        retryAfterSec: retryAfter,
    });
    const options = {
        status: 429,
        headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(retryAfter),
        },
    };
    if (typeof createResponseFn === 'function') {
        return createResponseFn(body, options);
    }
    return new Response(body, options);
}

/**
 * 校验同 IP 24 小时自助注册上限，并返回 commit 函数（仅注册真正成功后落库）
 * @param {{ db: any, ip?: string, maxPerDay?: number, now?: number }} options
 * @returns {Promise<{ allowed: boolean, status?: number, retryAfterSec?: number, error?: string, commit: () => Promise<void> }>}
 */
export async function checkAndRecordRegistrationIp({ db, ip = '', maxPerDay = 3, now = Date.now() }) {
    const cleanIp = sanitizeKeyPart(ip);
    const limit = Math.max(1, Math.floor(Number(maxPerDay) || 3));
    if (!cleanIp || !db || typeof db.get !== 'function') {
        return { allowed: true, commit: async () => {} };
    }

    const key = `${REGISTER_RATE_PREFIX}${cleanIp}`;
    /** @type {number[]} */
    let timestamps = [];
    try {
        const raw = await db.get(key);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) {
            timestamps = parsed.map(Number).filter(ts => Number.isFinite(ts) && (now - ts) < ONE_DAY_MS);
        }
    } catch {
        timestamps = [];
    }

    if (timestamps.length >= limit) {
        const oldest = Math.min(...timestamps);
        const retryAfterSec = Math.max(1, Math.ceil((oldest + ONE_DAY_MS - now) / 1000));
        return {
            allowed: false,
            status: 429,
            retryAfterSec,
            error: '当前 IP 今日注册次数已达上限，请明天再试',
            commit: async () => {},
        };
    }

    return {
        allowed: true,
        commit: async () => {
            if (typeof db.put !== 'function') return;
            const next = [...timestamps, now];
            try {
                await db.put(key, JSON.stringify(next), { expirationTtl: 86400 });
            } catch (error) {
                console.warn('Failed to persist registration IP limit:', error);
            }
        },
    };
}
