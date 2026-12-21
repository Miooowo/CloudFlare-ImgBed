// @ts-check
/**
 * 多用户登录、我的文件（专属目录）与管理员用户管理外挂界面
 * 沿用 browse-view.js 模式，无需重新构建 Vue 前端
 */

/**
 * 判断是否为普通用户「我的文件」路由
 * @param {string} pathname
 * @returns {boolean}
 */
export function isMyFilesPath(pathname) {
    const path = String(pathname || '').replace(/\/+$/, '');
    return path === '/my-files';
}

/**
 * 判断是否为管理员「用户管理」路由
 * @param {string} pathname
 * @returns {boolean}
 */
export function isAdminUsersPath(pathname) {
    const path = String(pathname || '').replace(/\/+$/, '');
    return path === '/admin-users';
}

/**
 * 判断是否为普通用户登录路由
 * @param {string} pathname
 * @returns {boolean}
 */
export function isUserLoginPath(pathname) {
    const path = String(pathname || '').replace(/\/+$/, '');
    return path === '/user-login';
}

/**
 * 判断是否为普通用户自助注册路由
 * @param {string} pathname
 * @returns {boolean}
 */
export function isUserRegisterPath(pathname) {
    const path = String(pathname || '').replace(/\/+$/, '');
    return path === '/user-register';
}

/**
 * 前端用户名规则校验（与后端 validateNewUsername 保持一致）
 * @param {string} raw
 * @returns {string | null}
 */
export function validateUsernameInput(raw) {
    const normalized = String(raw || '').trim().toLowerCase();
    if (normalized.length < 3) return '用户名长度不能少于 3 个字符';
    if (normalized.length > 16) return '用户名长度不能超过 16 个字符';
    if (normalized.startsWith('-')) return '用户名不能以连字符 (-) 开头';
    if (normalized.startsWith('.')) return '用户名不能以点号 (.) 开头';
    if (normalized.endsWith('.')) return '用户名不能以点号 (.) 结尾';
    if (normalized.includes('..')) return '用户名不能包含连续点号 (..)';
    if (!/^[a-z0-9_.-]+$/.test(normalized)) return '用户名仅支持字母、数字及特殊字符 _ . -';
    return null;
}

/**
 * 前端密码规则校验（与后端 validatePasswordPolicy 保持一致）
 * @param {string} password
 * @param {string} [username='']
 * @returns {string | null}
 */
export function validatePasswordInput(password, username = '') {
    const value = String(password || '');
    if (value.length < 8) return '密码长度不能少于 8 个字符';
    if (value.length > 128) return '密码长度不能超过 128 个字符';
    if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return '密码必须至少包含一个字母和一个数字';
    const cleanUser = String(username || '').trim().toLowerCase();
    if (cleanUser && value.toLowerCase().includes(cleanUser)) return '密码不能包含用户名';
    return null;
}

/**
 * 生成 VIP 等级与升级进度文案
 * @param {any} vip
 * @returns {string}
 */
export function formatVipSummary(vip) {
    if (!vip || typeof vip !== 'object') {
        return 'VIP0 · 单批 15 个 · 冷却 15 秒';
    }
    const base = `${vip.tier || 'VIP0'} · 单批 ${vip.maxFiles ?? 15} 个 · 冷却 ${vip.cooldownSec ?? 15} 秒`;
    if (vip.nextTier && Number(vip.invitesNeeded) > 0) {
        return `${base}（再拉 ${vip.invitesNeeded} 人升 ${vip.nextTier}）`;
    }
    return `${base}（已满级）`;
}

/**
 * 生成实时上传额度与冷却倒计时标签
 * @param {any} quota
 * @param {number} [now=Date.now()]
 * @returns {string}
 */
export function formatCooldownLabel(quota, now = Date.now()) {
    if (!quota || typeof quota !== 'object') return '';
    if (quota.exempt || quota.tier === 'admin') {
        return '管理员（无限上传）';
    }
    const cooldownUntil = Number(quota.cooldownUntil) || 0;
    const liveRetry = cooldownUntil > now
        ? Math.max(1, Math.ceil((cooldownUntil - now) / 1000))
        : (Number(quota.retryAfterSec) > 0 && cooldownUntil === 0 ? Math.ceil(Number(quota.retryAfterSec)) : 0);
    if (liveRetry > 0) {
        return `冷却中 ${liveRetry}s`;
    }
    const tierName = quota.tier === 'guest' ? '访客' : (quota.tier || 'VIP0');
    const maxFiles = Number(quota.maxFiles) || 1;
    const remaining = quota.remaining !== undefined && quota.remaining !== null
        ? Math.max(0, Math.min(maxFiles, Number(quota.remaining)))
        : maxFiles;
    return `${tierName} ${remaining}/${maxFiles} · ${quota.cooldownSec || 30}s`;
}

/**
 * 校验本次选中的待上传文件数量是否超出当前剩余额度或处于冷却中
 * @param {number} selectedCount
 * @param {any} quota
 * @param {number} [now=Date.now()]
 * @returns {string | null}
 */
export function validateBatchSelectionCount(selectedCount, quota, now = Date.now()) {
    if (!quota || quota.exempt || quota.tier === 'admin') return null;
    const cooldownUntil = Number(quota.cooldownUntil) || 0;
    const liveRetry = cooldownUntil > now
        ? Math.max(1, Math.ceil((cooldownUntil - now) / 1000))
        : 0;
    if (liveRetry > 0) {
        return `上传冷却中，请 ${liveRetry} 秒后再试`;
    }
    const remaining = quota.remaining !== undefined && quota.remaining !== null
        ? Number(quota.remaining)
        : Number(quota.maxFiles) || 1;
    if (selectedCount > remaining) {
        return `当前剩余上传额度 ${remaining} 个，已选 ${selectedCount} 个，请分批上传`;
    }
    return null;
}

/**
 * 计算用户在自己专属目录内上传/浏览时的规范化目标目录
 * @param {string} homeDir
 * @param {string} [subDir='']
 * @returns {string}
 */
export function resolveUserTargetFolder(homeDir, subDir = '') {
    const cleanHome = String(homeDir || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!cleanHome) return '';
    const cleanSub = String(subDir || '')
        .trim()
        .replace(/\\/g, '/')
        .split('/')
        .filter(seg => seg && seg !== '.' && seg !== '..')
        .join('/');
    if (!cleanSub) return cleanHome;
    if (cleanSub === cleanHome || cleanSub.startsWith(`${cleanHome}/`)) {
        return cleanSub;
    }
    return `${cleanHome}/${cleanSub}`;
}

/**
 * 构建用户专属目录上传接口 URL，透传默认上传渠道配置
 * @param {string} targetFolder
 * @param {{ defaultUploadChannel?: string, defaultChannelName?: string } | null} [userConfig=null]
 * @returns {string}
 */
export function buildUserUploadUrl(targetFolder, userConfig = null) {
    const params = new URLSearchParams();
    params.set('uploadFolder', String(targetFolder || ''));
    const channel = userConfig?.defaultUploadChannel ? String(userConfig.defaultUploadChannel).trim() : '';
    if (channel) {
        params.set('uploadChannel', channel);
    }
    const channelName = userConfig?.defaultChannelName ? String(userConfig.defaultChannelName).trim() : '';
    if (channelName) {
        params.set('channelName', channelName);
    }
    return `/upload?${params.toString()}`;
}

/**
 * 判断目标上传目录是否撞上其他用户的专属目录（用于前端提示，最终仍由后端 403 硬拦截）
 * @param {string} folder
 * @param {{ isAdmin?: boolean, username?: string, homeDir?: string } | null | undefined} currentUser
 * @param {Array<{ username: string, homeDir: string }>} knownUsers
 * @returns {string | null}
 */
export function isProtectedFolderWarning(folder, currentUser, knownUsers = []) {
    if (currentUser?.isAdmin) return null;
    const norm = String(folder || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!norm || !Array.isArray(knownUsers)) return null;
    for (const user of knownUsers) {
        const home = String(user?.homeDir || '').trim().replace(/^\/+|\/+$/g, '');
        if (!home) continue;
        if (norm === home || norm.startsWith(`${home}/`)) {
            if (currentUser?.username === user.username && currentUser?.homeDir === home) {
                return null;
            }
            return `不能上传到其他用户（${user.username}）的专属文件夹`;
        }
    }
    return null;
}

/**
 * @param {string} fileId
 * @returns {string}
 */
function encodeFileId(fileId) {
    return String(fileId || '').split('/').map(encodeURIComponent).join('/');
}

/**
 * @param {string} raw
 * @returns {string}
 */
function formatDate(raw) {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return '-';
    return new Date(num).toLocaleString();
}

/**
 * @returns {boolean}
 */
function isDarkMode() {
    return typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
}

const STYLE_ID = 'user-space-style';

function ensureStyle() {
    if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
#user-space-bar {
  position: fixed;
  bottom: 16px;
  left: 16px;
  z-index: 950;
  display: flex;
  gap: 8px;
  align-items: center;
  font-family: system-ui, -apple-system, sans-serif;
}
#user-space-bar a, #user-space-bar button {
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 13px;
  line-height: 1.2;
  text-decoration: none;
  cursor: pointer;
  border: 1px solid rgba(128,128,128,0.28);
  background: rgba(255,255,255,0.88);
  color: #1f2937;
  backdrop-filter: blur(8px);
  white-space: nowrap;
}
html.dark #user-space-bar a, html.dark #user-space-bar button {
  background: rgba(28,28,32,0.86);
  color: #f3f4f6;
  border-color: rgba(255,255,255,0.18);
}
#user-space-bar a:hover, #user-space-bar button:hover {
  border-color: #f59e0b;
}
@media (max-width: 768px) {
  #user-space-bar {
    left: 50%;
    right: auto;
    bottom: 52px;
    transform: translateX(-50%);
    max-width: calc(100vw - 24px);
    flex-wrap: wrap;
    justify-content: center;
  }
}
#user-space-toast {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 1200;
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 13px;
  color: #fff;
  background: #dc2626;
  box-shadow: 0 8px 24px rgba(0,0,0,0.22);
  max-width: 340px;
}
#user-space-toast[data-kind="ok"] {
  background: #16a34a;
}
#user-space-fallback {
  position: fixed;
  inset: 0;
  z-index: 940;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: #f5f5f7;
  color: #1f2937;
  font-family: system-ui, -apple-system, sans-serif;
}
html.dark #user-space-fallback {
  background: #0f0f0f;
  color: #f3f4f6;
}
#user-space-fallback .us-fallback-card {
  max-width: 420px;
  width: 100%;
  background: #fff;
  border: 1px solid rgba(128,128,128,0.22);
  border-radius: 14px;
  padding: 22px;
  box-shadow: 0 8px 28px rgba(0,0,0,0.12);
}
html.dark #user-space-fallback .us-fallback-card {
  background: #1c1e24;
  border-color: rgba(255,255,255,0.14);
}
#user-space-fallback pre {
  margin: 12px 0;
  padding: 10px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  background: rgba(128,128,128,0.12);
  max-height: 140px;
  overflow: auto;
}
.us-page {
  position: fixed;
  inset: 0;
  z-index: 980;
  overflow: auto;
  padding: 24px clamp(16px, 4vw, 40px) 48px;
  background: #f5f5f7;
  color: #1f2937;
  font-family: system-ui, -apple-system, sans-serif;
}
html.dark .us-page {
  background: #111216;
  color: #f3f4f6;
}
.us-shell {
  max-width: 1120px;
  margin: 0 auto;
}
.us-header {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
}
.us-header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.us-title {
  font-size: 22px;
  font-weight: 700;
  margin: 0;
}
.us-badge {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  background: rgba(245,158,11,0.16);
  color: #b45309;
}
html.dark .us-badge {
  color: #fcd34d;
}
.us-card {
  background: #fff;
  border: 1px solid rgba(128,128,128,0.18);
  border-radius: 14px;
  padding: 20px;
  box-shadow: 0 4px 18px rgba(0,0,0,0.05);
  margin-bottom: 18px;
}
html.dark .us-card {
  background: #1c1e24;
  border-color: rgba(255,255,255,0.12);
}
.us-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
.us-input {
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid rgba(128,128,128,0.35);
  background: transparent;
  color: inherit;
  font-size: 14px;
}
.us-btn {
  padding: 8px 14px;
  border-radius: 8px;
  border: 1px solid rgba(128,128,128,0.3);
  background: #f3f4f6;
  color: #111827;
  cursor: pointer;
  font-size: 13px;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
html.dark .us-btn {
  background: #2b2e37;
  color: #f3f4f6;
}
.us-btn-primary {
  background: #f59e0b;
  color: #111827;
  border-color: #f59e0b;
  font-weight: 600;
}
.us-btn-danger {
  background: #ef4444;
  color: #fff;
  border-color: #ef4444;
}
.us-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 14px;
}
.us-file-card {
  border: 1px solid rgba(128,128,128,0.2);
  border-radius: 12px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.us-thumb {
  width: 100%;
  height: 140px;
  object-fit: cover;
  border-radius: 8px;
  background: rgba(128,128,128,0.12);
}
.us-file-name {
  font-size: 13px;
  font-weight: 600;
  word-break: break-all;
}
.us-file-meta {
  font-size: 11px;
  opacity: 0.72;
  word-break: break-all;
}
.us-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.us-actions .us-btn {
  padding: 4px 8px;
  font-size: 12px;
}
.us-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.us-table th, .us-table td {
  text-align: left;
  padding: 10px 8px;
  border-bottom: 1px solid rgba(128,128,128,0.18);
}
.us-login-box {
  max-width: 400px;
  margin: 10vh auto 0;
}
.us-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
}
.us-hint {
  font-size: 12px;
  opacity: 0.75;
}
`;
    document.head.appendChild(style);
}

/** @type {number | null} */
let toastTimer = null;

/**
 * @param {string} message
 * @param {'error' | 'ok'} [kind='error']
 */
function showToast(message, kind = 'error') {
    if (typeof document === 'undefined') return;
    ensureStyle();
    let el = document.getElementById('user-space-toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'user-space-toast';
        document.body.appendChild(el);
    }
    el.dataset.kind = kind;
    el.textContent = message;
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
        el?.remove();
        toastTimer = null;
    }, 3600);
}

/** @type {any} */
let cachedSession = null;
/** @type {any} */
let cachedQuota = null;
/** @type {number | null} */
let quotaTimer = null;

function stopQuotaTimer() {
    if (quotaTimer !== null) {
        clearInterval(quotaTimer);
        quotaTimer = null;
    }
}

/**
 * 定时刷新顶部额度徽章的冷却倒计时
 * @param {HTMLElement} badge
 */
function startQuotaCountdown(badge) {
    stopQuotaTimer();
    const render = () => {
        badge.textContent = formatCooldownLabel(cachedQuota, Date.now());
        if (!cachedQuota || cachedQuota.exempt) {
            stopQuotaTimer();
            return;
        }
        const until = Number(cachedQuota.cooldownUntil) || 0;
        if (until > 0 && Date.now() >= until) {
            cachedQuota = {
                ...cachedQuota,
                remaining: cachedQuota.maxFiles,
                cooldownUntil: 0,
                retryAfterSec: 0,
            };
            badge.textContent = formatCooldownLabel(cachedQuota, Date.now());
            stopQuotaTimer();
        }
    };
    render();
    if (cachedQuota && Number(cachedQuota.cooldownUntil) > Date.now()) {
        quotaTimer = window.setInterval(render, 1000);
    }
}

async function fetchSession() {
    try {
        const res = await fetch('/api/auth/sessionCheck', { credentials: 'same-origin' });
        if (!res.ok) return null;
        cachedSession = await res.json();
        cachedQuota = cachedSession?.uploadQuota || cachedQuota;
        return cachedSession;
    } catch {
        return null;
    }
}

async function refreshQuota() {
    try {
        const res = await fetch('/api/uploadQuota', { credentials: 'same-origin' });
        if (!res.ok) return null;
        cachedQuota = await res.json();
        const badge = document.getElementById('us-quota-badge');
        if (badge) startQuotaCountdown(badge);
        return cachedQuota;
    } catch {
        return null;
    }
}

/** @type {any} */
let cachedUserConfig = null;

async function getUserConfig() {
    if (cachedUserConfig) return cachedUserConfig;
    try {
        const res = await fetch('/api/userConfig', { credentials: 'same-origin' });
        if (!res.ok) return {};
        cachedUserConfig = await res.json();
        return cachedUserConfig || {};
    } catch {
        return {};
    }
}

function installUploadInterceptor() {
    if (typeof window === 'undefined') return;
    const w = /** @type {any} */ (window);
    if (w.__userSpaceInterceptorInstalled) return;
    w.__userSpaceInterceptorInstalled = true;

    const origFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const response = await origFetch(input, init);
        const urlStr = typeof input === 'string' ? input : (input instanceof Request ? input.url : String(input));
        if (urlStr.includes('/upload')) {
            if (response.status === 403) {
                try {
                    const clone = response.clone();
                    const data = await clone.json();
                    if (data?.code === 'EXCLUSIVE_FOLDER_FORBIDDEN') {
                        showToast('无法上传到其他用户的专属文件夹', 'error');
                    }
                } catch {
                    // ignore parse error
                }
            } else if (response.status === 429) {
                try {
                    const clone = response.clone();
                    const data = await clone.json();
                    if (data?.code === 'UPLOAD_COOLDOWN') {
                        cachedQuota = data;
                        showToast(data.error || `上传冷却中，请 ${data.retryAfterSec || 1} 秒后再试`, 'error');
                        const badge = document.getElementById('us-quota-badge');
                        if (badge) startQuotaCountdown(badge);
                    }
                } catch {
                    // ignore parse error
                }
            } else if (response.ok && !urlStr.includes('/api/uploadQuota')) {
                refreshQuota();
            }
        }
        return response;
    };
}

/**
 * 尝试在主页将登录用户的专属文件夹预填到上传目录输入框
 * @param {string} homeDir
 */
function prefillHomepageFolder(homeDir) {
    if (typeof document === 'undefined' || !homeDir) return;
    const selectors = [
        'input[placeholder*="目录"]',
        'input[placeholder*="folder" i]',
        'input[name="uploadFolder"]',
    ];
    for (const sel of selectors) {
        const input = /** @type {HTMLInputElement | null} */ (document.querySelector(sel));
        if (input && !input.value) {
            input.value = homeDir;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            break;
        }
    }
}

async function mountTopBar() {
    if (typeof document === 'undefined' || !document.body) return;
    if (
        isMyFilesPath(location.pathname)
        || isAdminUsersPath(location.pathname)
        || isUserLoginPath(location.pathname)
        || isUserRegisterPath(location.pathname)
    ) {
        stopQuotaTimer();
        document.getElementById('user-space-bar')?.remove();
        return;
    }
    ensureStyle();
    const session = await fetchSession();
    if (!session) return;

    let bar = document.getElementById('user-space-bar');
    if (!bar) {
        bar = document.createElement('nav');
        bar.id = 'user-space-bar';
        bar.setAttribute('aria-label', '用户空间导航');
        document.body.appendChild(bar);
    }
    bar.replaceChildren();

    if (session.uploadQuota) {
        const quotaBadge = document.createElement('button');
        quotaBadge.type = 'button';
        quotaBadge.id = 'us-quota-badge';
        quotaBadge.title = '当前上传额度与冷却时间（点击刷新）';
        quotaBadge.addEventListener('click', () => { refreshQuota(); });
        bar.appendChild(quotaBadge);
        startQuotaCountdown(quotaBadge);
    }

    if (session.valid && session.authType === 'user' && session.user?.homeDir) {
        const tierLabel = session.user?.vip?.tier || 'VIP0';
        const filesLink = document.createElement('a');
        filesLink.href = '/my-files';
        filesLink.textContent = `我的文件 (${tierLabel} · ${session.user.username})`;
        filesLink.addEventListener('click', (e) => {
            e.preventDefault();
            navigateToOverlay('/my-files');
        });
        bar.appendChild(filesLink);

        const logoutBtn = document.createElement('button');
        logoutBtn.type = 'button';
        logoutBtn.textContent = '退出';
        logoutBtn.addEventListener('click', async () => {
            await fetch('/api/auth/logout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ authType: 'user' }),
            });
            cachedSession = null;
            cachedQuota = null;
            showToast('已退出登录', 'ok');
            mountTopBar();
        });
        bar.appendChild(logoutBtn);

        prefillHomepageFolder(session.user.homeDir);
    } else if (session.valid && session.authType === 'admin') {
        const adminLink = document.createElement('a');
        adminLink.href = '/admin-users';
        adminLink.textContent = '用户管理';
        adminLink.addEventListener('click', (e) => {
            e.preventDefault();
            navigateToOverlay('/admin-users');
        });
        bar.appendChild(adminLink);
    } else {
        const loginLink = document.createElement('a');
        loginLink.href = '/user-login';
        loginLink.textContent = '用户登录';
        loginLink.addEventListener('click', (e) => {
            e.preventDefault();
            navigateToOverlay('/user-login');
        });
        bar.appendChild(loginLink);

        if (session.registrationMode !== 'closed') {
            const registerLink = document.createElement('a');
            registerLink.href = '/user-register';
            registerLink.textContent = '注册';
            registerLink.addEventListener('click', (e) => {
                e.preventDefault();
                navigateToOverlay('/user-register');
            });
            bar.appendChild(registerLink);
        }
    }
}

/** @type {string[]} */
const recentClientErrors = [];
/** @type {number | null} */
let fallbackTimer = null;
/** @type {MutationObserver | null} */
let appMountObserver = null;

function installErrorCapture() {
    if (typeof window === 'undefined') return;
    const w = /** @type {any} */ (window);
    if (w.__userSpaceErrorCaptureInstalled) return;
    w.__userSpaceErrorCaptureInstalled = true;
    const record = (msg) => {
        const text = String(msg || '').trim().slice(0, 220);
        if (!text) return;
        recentClientErrors.push(text);
        if (recentClientErrors.length > 3) recentClientErrors.shift();
    };
    window.addEventListener('error', (event) => {
        record(event?.message || event?.error?.message || (event?.target && /** @type {any} */ (event.target).src ? `资源加载失败: ${/** @type {any} */ (event.target).src}` : ''));
    }, true);
    window.addEventListener('unhandledrejection', (event) => {
        const reason = event?.reason;
        record(reason?.message || String(reason || ''));
    });
}

/**
 * 切换至用户空间外挂路由（无需刷新重载 Vue 主包）
 * @param {string} path
 */
function navigateToOverlay(path) {
    if (location.pathname === path) {
        syncRoute();
        return;
    }
    history.pushState({}, '', path);
}

function clearFallbackBanner() {
    if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
    }
    if (appMountObserver) {
        appMountObserver.disconnect();
        appMountObserver = null;
    }
    document.getElementById('user-space-fallback')?.remove();
}

function isHomeMounted() {
    if (typeof document === 'undefined') return true;
    const app = document.getElementById('app');
    if (!app) return false;
    if (app.innerHTML.trim().length === 0) return false;
    const rect = app.getBoundingClientRect();
    return rect.height > 0 || app.children.length > 0;
}

function renderHomeFallback() {
    if (typeof document === 'undefined') return;
    const path = String(location.pathname || '').replace(/\/+$/, '');
    if (path !== '' && path !== '/') return;
    if (isHomeMounted()) {
        clearFallbackBanner();
        return;
    }
    ensureStyle();
    if (document.getElementById('user-space-fallback')) return;

    const panel = document.createElement('div');
    panel.id = 'user-space-fallback';

    const card = document.createElement('div');
    card.className = 'us-fallback-card';

    const title = document.createElement('h2');
    title.className = 'us-title';
    title.style.marginBottom = '8px';
    title.textContent = '主页资源未完成加载';

    const desc = document.createElement('p');
    desc.className = 'us-hint';
    desc.style.margin = '0 0 12px';
    desc.textContent = '当前预览环境可能网络较慢，主界面脚本尚未渲染完成。你可以刷新重试，或直接进入登录/注册界面。';

    card.append(title, desc);

    if (recentClientErrors.length > 0) {
        const pre = document.createElement('pre');
        pre.textContent = recentClientErrors.join('\n');
        card.appendChild(pre);
    }

    const actions = document.createElement('div');
    actions.className = 'us-row';
    actions.style.marginTop = '12px';

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'us-btn us-btn-primary';
    retryBtn.textContent = '刷新重试';
    retryBtn.addEventListener('click', () => location.reload());
    actions.appendChild(retryBtn);

    if (cachedSession?.valid && cachedSession?.authType === 'user') {
        const myFilesBtn = document.createElement('button');
        myFilesBtn.type = 'button';
        myFilesBtn.className = 'us-btn';
        myFilesBtn.textContent = '我的文件';
        myFilesBtn.addEventListener('click', () => navigateToOverlay('/my-files'));
        actions.appendChild(myFilesBtn);
    } else {
        const loginBtn = document.createElement('button');
        loginBtn.type = 'button';
        loginBtn.className = 'us-btn';
        loginBtn.textContent = '用户登录';
        loginBtn.addEventListener('click', () => navigateToOverlay('/user-login'));
        actions.appendChild(loginBtn);

        if (cachedSession?.registrationMode !== 'closed') {
            const regBtn = document.createElement('button');
            regBtn.type = 'button';
            regBtn.className = 'us-btn';
            regBtn.textContent = '注册账号';
            regBtn.addEventListener('click', () => navigateToOverlay('/user-register'));
            actions.appendChild(regBtn);
        }
    }

    card.appendChild(actions);
    panel.appendChild(card);
    document.body.appendChild(panel);
}

function scheduleHomeFallbackCheck() {
    if (typeof document === 'undefined') return;
    clearFallbackBanner();
    const path = String(location.pathname || '').replace(/\/+$/, '');
    if (path !== '' && path !== '/') return;
    const app = document.getElementById('app');
    if (app && typeof MutationObserver !== 'undefined') {
        appMountObserver = new MutationObserver(() => {
            if (isHomeMounted()) {
                clearFallbackBanner();
            }
        });
        appMountObserver.observe(app, { childList: true, subtree: true });
    }
    fallbackTimer = window.setTimeout(() => {
        fallbackTimer = null;
        if (!isHomeMounted()) {
            renderHomeFallback();
        }
    }, 5000);
}

function clearOverlayPages() {
    clearFallbackBanner();
    document.getElementById('user-space-page')?.remove();
}

/**
 * @returns {HTMLDivElement}
 */
function createPageRoot() {
    clearOverlayPages();
    ensureStyle();
    const root = document.createElement('div');
    root.id = 'user-space-page';
    root.className = 'us-page';
    if (isDarkMode()) root.dataset.theme = 'dark';
    root.addEventListener('click', (event) => {
        const target = /** @type {HTMLElement | null} */ (event.target);
        const anchor = target?.closest?.('a[href]');
        if (!anchor) return;
        const href = anchor.getAttribute('href') || '';
        if (isUserLoginPath(href) || isUserRegisterPath(href) || isMyFilesPath(href) || isAdminUsersPath(href)) {
            event.preventDefault();
            navigateToOverlay(href);
        }
    });
    document.body.appendChild(root);
    return root;
}

function mountUserLoginPage() {
    const root = createPageRoot();
    root.innerHTML = `
      <div class="us-login-box us-card">
        <h1 class="us-title" style="margin-bottom:8px;">用户登录</h1>
        <p class="us-hint" style="margin-bottom:16px;">登录后可管理自己的专属文件夹，并享受更高上传上限与邀请升级权益。</p>
        <form id="us-login-form">
          <div class="us-field">
            <label for="us-login-username">用户名</label>
            <input id="us-login-username" class="us-input" type="text" required autocomplete="username" />
          </div>
          <div class="us-field">
            <label for="us-login-password">密码</label>
            <input id="us-login-password" class="us-input" type="password" required autocomplete="current-password" />
          </div>
          <div class="us-row" style="justify-content:space-between;margin-top:16px;">
            <div class="us-row">
              <a class="us-btn" href="/">返回主页</a>
              <a class="us-btn" href="/user-register">注册账号</a>
            </div>
            <button class="us-btn us-btn-primary" type="submit">登录</button>
          </div>
          <p id="us-login-error" class="us-hint" style="color:#dc2626;margin-top:10px;"></p>
        </form>
      </div>
    `;

    const form = /** @type {HTMLFormElement} */ (root.querySelector('#us-login-form'));
    const errEl = /** @type {HTMLElement} */ (root.querySelector('#us-login-error'));
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errEl.textContent = '';
        const username = /** @type {HTMLInputElement} */ (root.querySelector('#us-login-username')).value.trim();
        const password = /** @type {HTMLInputElement} */ (root.querySelector('#us-login-password')).value;
        try {
            const res = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ username, password }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                errEl.textContent = data?.error || '用户名或密码错误';
                return;
            }
            cachedSession = { valid: true, authType: 'user', user: data.user };
            history.pushState({}, '', '/my-files');
            syncRoute();
        } catch {
            errEl.textContent = '网络请求失败，请稍后重试';
        }
    });
}

async function mountUserRegisterPage() {
    const root = createPageRoot();
    const urlInvite = new URLSearchParams(location.search).get('invite') || '';
    root.innerHTML = '<div class="us-login-box us-card"><p class="us-hint">正在加载注册设置...</p></div>';

    let mode = 'open';
    try {
        const res = await fetch('/api/auth/register', { credentials: 'same-origin' });
        if (res.ok) {
            const cfg = await res.json();
            mode = cfg.registrationMode || 'open';
        }
    } catch {
        mode = 'open';
    }

    if (mode === 'closed') {
        root.innerHTML = `
          <div class="us-login-box us-card">
            <h1 class="us-title" style="margin-bottom:8px;">注册已关闭</h1>
            <p class="us-hint" style="margin-bottom:16px;">当前站点暂时关闭了自助注册，请联系管理员创建账号。</p>
            <div class="us-row">
              <a class="us-btn" href="/">返回主页</a>
              <a class="us-btn us-btn-primary" href="/user-login">去登录</a>
            </div>
          </div>
        `;
        return;
    }

    const inviteRequired = mode === 'invite_only';
    root.innerHTML = `
      <div class="us-login-box us-card">
        <h1 class="us-title" style="margin-bottom:8px;">注册账号</h1>
        <p class="us-hint" style="margin-bottom:16px;">注册后自动创建你的专属文件夹 <code>users/&lt;用户名&gt;</code>，默认可一次上传 15 个文件（冷却 15 秒）。</p>
        <form id="us-register-form">
          <div class="us-field">
            <label for="us-reg-username">用户名（3-16位，字母/数字/_ . -，不能以 - 或 . 开头）</label>
            <input id="us-reg-username" class="us-input" type="text" required minlength="3" maxlength="16" autocomplete="username" />
          </div>
          <div class="us-field">
            <label for="us-reg-display">昵称（可选）</label>
            <input id="us-reg-display" class="us-input" type="text" />
          </div>
          <div class="us-field">
            <label for="us-reg-password">密码（8-128位，含字母和数字，不能包含用户名）</label>
            <input id="us-reg-password" class="us-input" type="password" required minlength="8" maxlength="128" autocomplete="new-password" />
          </div>
          <div class="us-field">
            <label for="us-reg-invite">邀请码${inviteRequired ? '（必填）' : '（选填）'}</label>
            <input id="us-reg-invite" class="us-input" type="text" ${inviteRequired ? 'required' : ''} placeholder="输入好友的 8 位邀请码" />
          </div>
          <div class="us-row" style="justify-content:space-between;margin-top:16px;">
            <div class="us-row">
              <a class="us-btn" href="/">返回主页</a>
              <a class="us-btn" href="/user-login">已有账号</a>
            </div>
            <button class="us-btn us-btn-primary" type="submit">立即注册</button>
          </div>
          <p id="us-reg-error" class="us-hint" style="color:#dc2626;margin-top:10px;"></p>
        </form>
      </div>
    `;

    const inviteInput = /** @type {HTMLInputElement} */ (root.querySelector('#us-reg-invite'));
    if (urlInvite) inviteInput.value = urlInvite.trim().toUpperCase();

    const form = /** @type {HTMLFormElement} */ (root.querySelector('#us-register-form'));
    const errEl = /** @type {HTMLElement} */ (root.querySelector('#us-reg-error'));
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errEl.textContent = '';
        const username = /** @type {HTMLInputElement} */ (root.querySelector('#us-reg-username')).value.trim();
        const displayName = /** @type {HTMLInputElement} */ (root.querySelector('#us-reg-display')).value.trim();
        const password = /** @type {HTMLInputElement} */ (root.querySelector('#us-reg-password')).value;
        const inviteCode = inviteInput.value.trim();
        const userErr = validateUsernameInput(username);
        if (userErr) {
            errEl.textContent = userErr;
            return;
        }
        const pwdErr = validatePasswordInput(password, username);
        if (pwdErr) {
            errEl.textContent = pwdErr;
            return;
        }
        try {
            const res = await fetch('/api/auth/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ username, displayName, password, inviteCode }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                errEl.textContent = data?.error || '注册失败，请检查输入信息';
                return;
            }
            cachedSession = { valid: true, authType: 'user', user: data.user };
            showToast(`注册成功！已分配专属目录：${data.user.homeDir}`, 'ok');
            history.pushState({}, '', '/my-files');
            syncRoute();
        } catch {
            errEl.textContent = '网络请求失败，请稍后重试';
        }
    });
}

async function mountMyFilesPage() {
    const root = createPageRoot();
    root.innerHTML = '<div class="us-shell"><p>正在加载用户信息...</p></div>';

    const meRes = await fetch('/api/user/me', { credentials: 'same-origin' });
    if (meRes.status === 401) {
        history.replaceState({}, '', '/user-login');
        mountUserLoginPage();
        return;
    }
    const meData = await meRes.json();
    const user = meData.user;
    let currentQuota = meData.uploadQuota || null;
    cachedQuota = currentQuota;
    let currentDir = user.homeDir;
    let searchKeyword = '';
    /** @type {Set<string>} */
    const selectedIds = new Set();

    root.innerHTML = `
      <div class="us-shell">
        <div class="us-header">
          <div class="us-header-left">
            <h1 class="us-title">我的文件</h1>
            <span class="us-badge" id="us-home-badge"></span>
          </div>
          <div class="us-row">
            <a class="us-btn" href="/">主页上传</a>
            <button type="button" class="us-btn" id="us-toggle-pwd-btn">修改密码</button>
            <button type="button" class="us-btn" id="us-logout-btn">退出登录</button>
          </div>
        </div>
        <div class="us-card" id="us-pwd-card" style="display:none;">
          <strong style="display:block;margin-bottom:8px;">修改密码</strong>
          <p class="us-hint" style="margin:0 0 12px;">新密码需 8-128 位，至少包含一个字母和一个数字，不能包含用户名，且不能与最近使用过的 6 个密码相同。</p>
          <form id="us-change-pwd-form" class="us-row">
            <input id="us-cur-pwd" class="us-input" type="password" placeholder="当前密码" required autocomplete="current-password" />
            <input id="us-new-pwd" class="us-input" type="password" placeholder="新密码（8-128位）" required minlength="8" maxlength="128" autocomplete="new-password" />
            <input id="us-confirm-pwd" class="us-input" type="password" placeholder="确认新密码" required minlength="8" maxlength="128" autocomplete="new-password" />
            <button type="submit" class="us-btn us-btn-primary">保存新密码</button>
          </form>
        </div>
        <div class="us-card" id="us-vip-card">
          <div class="us-row" style="justify-content:space-between;">
            <div>
              <strong id="us-vip-summary"></strong>
              <p class="us-hint" id="us-vip-detail" style="margin:6px 0 0;"></p>
            </div>
            <div class="us-row">
              <span class="us-badge" id="us-my-quota-badge"></span>
              <code id="us-invite-code" style="padding:4px 8px;border-radius:6px;background:rgba(128,128,128,0.14);"></code>
              <button type="button" class="us-btn" id="us-copy-code-btn">复制邀请码</button>
              <button type="button" class="us-btn us-btn-primary" id="us-copy-link-btn">复制邀请链接</button>
            </div>
          </div>
        </div>
        <div class="us-card">
          <div class="us-row" style="justify-content:space-between;">
            <div class="us-row">
              <input id="us-search-input" class="us-input" placeholder="搜索文件名..." />
              <button type="button" class="us-btn" id="us-search-btn">搜索</button>
              <button type="button" class="us-btn" id="us-refresh-btn">刷新</button>
              <button type="button" class="us-btn" id="us-up-btn">返回上级</button>
            </div>
            <div class="us-row">
              <input id="us-subfolder-input" class="us-input" placeholder="子目录名（可选）" style="width:150px;" />
              <label class="us-btn us-btn-primary" style="cursor:pointer;">
                上传到此目录
                <input id="us-upload-input" type="file" multiple style="display:none;" />
              </label>
              <button type="button" class="us-btn us-btn-danger" id="us-batch-delete-btn">批量删除</button>
            </div>
          </div>
          <p class="us-hint" id="us-current-dir-label" style="margin:10px 0 0;"></p>
        </div>
        <div class="us-card">
          <div id="us-dirs-bar" class="us-row" style="margin-bottom:12px;"></div>
          <div id="us-files-grid" class="us-grid"></div>
        </div>
      </div>
    `;

    /** @type {HTMLElement} */ (root.querySelector('#us-home-badge')).textContent = `专属目录：${user.homeDir}`;
    /** @type {HTMLElement} */ (root.querySelector('#us-vip-summary')).textContent = formatVipSummary(user.vip);
    /** @type {HTMLElement} */ (root.querySelector('#us-vip-detail')).textContent = `已有效邀请 ${user.referralCount || 0} 人 · 邀请规则：VIP1(拉1人→20个/10s) · VIP2(拉4人→25个/8s) · VIP3(拉9人→30个/6s)`;
    const inviteCodeText = user.inviteCode || '';
    /** @type {HTMLElement} */ (root.querySelector('#us-invite-code')).textContent = inviteCodeText || '暂无';
    const myQuotaBadge = /** @type {HTMLElement} */ (root.querySelector('#us-my-quota-badge'));
    myQuotaBadge.textContent = formatCooldownLabel(currentQuota);

    const pwdCard = /** @type {HTMLElement} */ (root.querySelector('#us-pwd-card'));
    root.querySelector('#us-toggle-pwd-btn')?.addEventListener('click', () => {
        pwdCard.style.display = pwdCard.style.display === 'none' ? 'block' : 'none';
    });
    root.querySelector('#us-change-pwd-form')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const currentPassword = /** @type {HTMLInputElement} */ (root.querySelector('#us-cur-pwd')).value;
        const newPassword = /** @type {HTMLInputElement} */ (root.querySelector('#us-new-pwd')).value;
        const confirmPassword = /** @type {HTMLInputElement} */ (root.querySelector('#us-confirm-pwd')).value;
        if (newPassword !== confirmPassword) {
            showToast('两次输入的新密码不一致', 'error');
            return;
        }
        const pwdErr = validatePasswordInput(newPassword, user.username);
        if (pwdErr) {
            showToast(pwdErr, 'error');
            return;
        }
        const r = await fetch('/api/user/password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ currentPassword, newPassword }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
            showToast(d.error || '修改密码失败', 'error');
            return;
        }
        /** @type {HTMLFormElement} */ (event.target).reset();
        pwdCard.style.display = 'none';
        showToast(d.message || '密码修改成功', 'ok');
    });

    root.querySelector('#us-copy-code-btn')?.addEventListener('click', async () => {
        if (!inviteCodeText) return;
        await navigator.clipboard?.writeText(inviteCodeText);
        showToast('已复制邀请码', 'ok');
    });
    root.querySelector('#us-copy-link-btn')?.addEventListener('click', async () => {
        if (!inviteCodeText) return;
        const link = `${location.origin}/user-register?invite=${encodeURIComponent(inviteCodeText)}`;
        await navigator.clipboard?.writeText(link);
        showToast('已复制邀请链接', 'ok');
    });

    const dirLabel = /** @type {HTMLElement} */ (root.querySelector('#us-current-dir-label'));
    const dirsBar = /** @type {HTMLElement} */ (root.querySelector('#us-dirs-bar'));
    const grid = /** @type {HTMLElement} */ (root.querySelector('#us-files-grid'));

    async function loadFiles() {
        dirLabel.textContent = `当前位置：${currentDir}`;
        selectedIds.clear();
        const params = new URLSearchParams({ dir: currentDir, count: '100' });
        if (searchKeyword) params.set('search', searchKeyword);
        const res = await fetch(`/api/user/files?${params.toString()}`, { credentials: 'same-origin' });
        if (!res.ok) {
            showToast('读取文件列表失败');
            return;
        }
        const data = await res.json();
        dirsBar.replaceChildren();
        for (const dir of (data.directories || [])) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'us-btn';
            btn.textContent = `📁 ${dir}`;
            btn.addEventListener('click', () => {
                currentDir = dir.replace(/\/+$/, '');
                loadFiles();
            });
            dirsBar.appendChild(btn);
        }

        grid.replaceChildren();
        const files = data.files || [];
        if (files.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'us-hint';
            empty.textContent = '这个目录里还没有文件。';
            grid.appendChild(empty);
            return;
        }

        for (const item of files) {
            const fileId = item.name;
            const meta = item.metadata || {};
            const card = document.createElement('div');
            card.className = 'us-file-card';

            if (String(meta.FileType || '').startsWith('image/')) {
                const img = document.createElement('img');
                img.className = 'us-thumb';
                img.loading = 'lazy';
                img.src = `/file/${encodeFileId(fileId)}`;
                img.alt = meta.FileName || fileId;
                card.appendChild(img);
            }

            const titleRow = document.createElement('label');
            titleRow.className = 'us-file-name';
            titleRow.style.display = 'flex';
            titleRow.style.gap = '6px';
            titleRow.style.alignItems = 'center';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.addEventListener('change', () => {
                if (checkbox.checked) selectedIds.add(fileId);
                else selectedIds.delete(fileId);
            });
            const nameSpan = document.createElement('span');
            nameSpan.textContent = meta.FileName || fileId.split('/').pop();
            titleRow.append(checkbox, nameSpan);
            card.appendChild(titleRow);

            const info = document.createElement('div');
            info.className = 'us-file-meta';
            info.textContent = `${fileId} · ${meta.FileSize || '0'} MB`;
            card.appendChild(info);

            const actions = document.createElement('div');
            actions.className = 'us-actions';

            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'us-btn';
            copyBtn.textContent = '复制链接';
            copyBtn.addEventListener('click', async () => {
                const link = `${location.origin}/file/${encodeFileId(fileId)}`;
                await navigator.clipboard?.writeText(link);
                showToast('已复制链接', 'ok');
            });

            const renameBtn = document.createElement('button');
            renameBtn.type = 'button';
            renameBtn.className = 'us-btn';
            renameBtn.textContent = '重命名';
            renameBtn.addEventListener('click', async () => {
                const next = prompt(`输入新路径（必须留在 ${user.homeDir}/ 下）`, fileId);
                if (!next || next === fileId) return;
                const r = await fetch(`/api/user/files/rename/${encodeFileId(fileId)}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({ newFileId: next }),
                });
                const d = await r.json().catch(() => ({}));
                if (!r.ok) showToast(d.message || d.error || '重命名失败');
                else {
                    showToast('重命名成功', 'ok');
                    loadFiles();
                }
            });

            const moveBtn = document.createElement('button');
            moveBtn.type = 'button';
            moveBtn.className = 'us-btn';
            moveBtn.textContent = '移动';
            moveBtn.addEventListener('click', async () => {
                const target = prompt(`移动到哪个目录（必须留在 ${user.homeDir} 内）`, currentDir);
                if (!target) return;
                const dist = resolveUserTargetFolder(user.homeDir, target);
                const r = await fetch(`/api/user/files/move/${encodeFileId(fileId)}?dist=${encodeURIComponent(dist)}`, {
                    method: 'POST',
                    credentials: 'same-origin',
                });
                const d = await r.json().catch(() => ({}));
                if (!r.ok) showToast(d.error || '移动失败');
                else {
                    showToast('移动成功', 'ok');
                    loadFiles();
                }
            });

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'us-btn us-btn-danger';
            delBtn.textContent = '删除';
            delBtn.addEventListener('click', async () => {
                if (!confirm(`确认删除 ${fileId}？`)) return;
                const r = await fetch(`/api/user/files/${encodeFileId(fileId)}`, {
                    method: 'DELETE',
                    credentials: 'same-origin',
                });
                if (!r.ok) showToast('删除失败');
                else {
                    showToast('已删除', 'ok');
                    loadFiles();
                }
            });

            actions.append(copyBtn, renameBtn, moveBtn, delBtn);
            card.appendChild(actions);
            grid.appendChild(card);
        }
    }

    root.querySelector('#us-search-btn')?.addEventListener('click', () => {
        searchKeyword = /** @type {HTMLInputElement} */ (root.querySelector('#us-search-input')).value.trim();
        loadFiles();
    });
    root.querySelector('#us-refresh-btn')?.addEventListener('click', loadFiles);
    root.querySelector('#us-up-btn')?.addEventListener('click', () => {
        if (currentDir === user.homeDir) return;
        const parent = currentDir.split('/').slice(0, -1).join('/');
        currentDir = parent.startsWith(user.homeDir) ? parent : user.homeDir;
        loadFiles();
    });
    root.querySelector('#us-logout-btn')?.addEventListener('click', async () => {
        await fetch('/api/auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ authType: 'user' }),
        });
        cachedSession = null;
        history.pushState({}, '', '/');
        syncRoute();
    });
    root.querySelector('#us-batch-delete-btn')?.addEventListener('click', async () => {
        if (selectedIds.size === 0) {
            showToast('请先勾选要删除的文件');
            return;
        }
        if (!confirm(`确认删除选中的 ${selectedIds.size} 个文件？`)) return;
        const r = await fetch('/api/user/files/delete-batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ fileIds: [...selectedIds] }),
        });
        if (!r.ok) showToast('批量删除失败');
        else {
            showToast('批量删除完成', 'ok');
            loadFiles();
        }
    });
    root.querySelector('#us-upload-input')?.addEventListener('change', async (e) => {
        const input = /** @type {HTMLInputElement} */ (e.target);
        const files = [...(input.files || [])];
        if (!files.length) return;
        const freshQuota = await refreshQuota();
        if (freshQuota) currentQuota = freshQuota;
        const limitMsg = validateBatchSelectionCount(files.length, currentQuota, Date.now());
        if (limitMsg) {
            input.value = '';
            showToast(limitMsg, 'error');
            myQuotaBadge.textContent = formatCooldownLabel(currentQuota);
            return;
        }
        const subDir = /** @type {HTMLInputElement} */ (root.querySelector('#us-subfolder-input')).value.trim();
        const targetFolder = resolveUserTargetFolder(currentDir, subDir);
        const userConfig = await getUserConfig();
        const uploadUrl = buildUserUploadUrl(targetFolder, userConfig);
        let okCount = 0;
        for (const f of files) {
            const fd = new FormData();
            fd.append('file', f);
            const r = await fetch(uploadUrl, {
                method: 'POST',
                credentials: 'same-origin',
                body: fd,
            });
            if (r.ok) okCount += 1;
            else if (r.status === 429) break;
        }
        input.value = '';
        const afterQuota = await refreshQuota();
        if (afterQuota) currentQuota = afterQuota;
        myQuotaBadge.textContent = formatCooldownLabel(currentQuota);
        showToast(`上传完成：${okCount}/${files.length}`, okCount === files.length ? 'ok' : 'error');
        loadFiles();
    });

    loadFiles();
}

async function mountAdminUsersPage() {
    const root = createPageRoot();
    root.innerHTML = `
      <div class="us-shell">
        <div class="us-header">
          <div class="us-header-left">
            <h1 class="us-title">用户管理</h1>
            <span class="us-badge">创建用户时自动分配专属文件夹 users/&lt;用户名&gt;</span>
          </div>
          <div class="us-row">
            <a class="us-btn" href="/">返回主页</a>
          </div>
        </div>
        <div class="us-card" id="us-reg-settings-card">
          <strong style="display:block;margin-bottom:10px;">自助注册与种子邀请码设置</strong>
          <div class="us-row">
            <label class="us-hint">注册模式
              <select id="us-reg-mode-select" class="us-input" style="margin-left:6px;">
                <option value="open">开放注册（邀请码选填）</option>
                <option value="invite_only">仅限邀请码注册</option>
                <option value="closed">关闭自助注册</option>
              </select>
            </label>
            <label class="us-hint">同 IP 每日注册上限
              <input id="us-reg-ip-limit" class="us-input" type="number" min="1" max="100" style="width:76px;margin-left:6px;" />
            </label>
            <button type="button" class="us-btn us-btn-primary" id="us-save-settings-btn">保存设置</button>
          </div>
          <div class="us-row" style="margin-top:10px;">
            <span class="us-hint">管理员种子邀请码：</span>
            <code id="us-admin-seed-code" style="padding:4px 8px;border-radius:6px;background:rgba(128,128,128,0.14);">未生成</code>
            <button type="button" class="us-btn" id="us-gen-seed-btn">生成/刷新种子码</button>
            <button type="button" class="us-btn" id="us-copy-seed-link-btn">复制注册链接</button>
            <button type="button" class="us-btn" id="us-clear-seed-btn">清除</button>
          </div>
        </div>
        <div class="us-card">
          <form id="us-create-user-form" class="us-row">
            <input id="us-new-username" class="us-input" placeholder="用户名（3-16位，禁 - 或 . 开头）" required minlength="3" maxlength="16" />
            <input id="us-new-display" class="us-input" placeholder="昵称（可选）" />
            <input id="us-new-password" class="us-input" type="password" placeholder="初始密码（8-128位，字母+数字）" required minlength="8" maxlength="128" />
            <button type="submit" class="us-btn us-btn-primary">创建用户</button>
          </form>
        </div>
        <div class="us-card" id="us-users-container">
          <p class="us-hint">正在加载用户列表...</p>
        </div>
      </div>
    `;

    const container = /** @type {HTMLElement} */ (root.querySelector('#us-users-container'));
    const modeSelect = /** @type {HTMLSelectElement} */ (root.querySelector('#us-reg-mode-select'));
    const ipLimitInput = /** @type {HTMLInputElement} */ (root.querySelector('#us-reg-ip-limit'));
    const seedCodeEl = /** @type {HTMLElement} */ (root.querySelector('#us-admin-seed-code'));
    let currentSeedCode = '';

    function applySettings(settings) {
        if (!settings) return;
        modeSelect.value = settings.registrationMode || 'open';
        ipLimitInput.value = String(settings.maxRegistrationsPerIpPerDay || 3);
        currentSeedCode = settings.adminInviteCode || '';
        seedCodeEl.textContent = currentSeedCode || '未生成';
    }

    root.querySelector('#us-save-settings-btn')?.addEventListener('click', async () => {
        const r = await fetch('/api/manage/users', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
                settings: {
                    registrationMode: modeSelect.value,
                    maxRegistrationsPerIpPerDay: Number(ipLimitInput.value) || 3,
                },
            }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) showToast(d.error || '保存失败');
        else {
            applySettings(d.settings);
            showToast('注册设置已保存', 'ok');
        }
    });
    root.querySelector('#us-gen-seed-btn')?.addEventListener('click', async () => {
        const r = await fetch('/api/manage/users', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ settings: { regenerateAdminInviteCode: true } }),
        });
        const d = await r.json().catch(() => ({}));
        if (r.ok) {
            applySettings(d.settings);
            showToast('已生成新的种子邀请码', 'ok');
        }
    });
    root.querySelector('#us-copy-seed-link-btn')?.addEventListener('click', async () => {
        if (!currentSeedCode) {
            showToast('请先生成种子邀请码');
            return;
        }
        const link = `${location.origin}/user-register?invite=${encodeURIComponent(currentSeedCode)}`;
        await navigator.clipboard?.writeText(link);
        showToast('已复制注册链接', 'ok');
    });
    root.querySelector('#us-clear-seed-btn')?.addEventListener('click', async () => {
        const r = await fetch('/api/manage/users', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ settings: { clearAdminInviteCode: true } }),
        });
        const d = await r.json().catch(() => ({}));
        if (r.ok) {
            applySettings(d.settings);
            showToast('已清除种子邀请码', 'ok');
        }
    });

    async function loadUsers() {
        const res = await fetch('/api/manage/users', { credentials: 'same-origin' });
        if (res.status === 401) {
            container.innerHTML = '<p>请先登录管理员账号后刷新本页。</p>';
            return;
        }
        const data = await res.json();
        applySettings(data.settings);
        const users = data.users || [];
        if (users.length === 0) {
            container.innerHTML = '<p class="us-hint">还没有创建任何用户。</p>';
            return;
        }

        const table = document.createElement('table');
        table.className = 'us-table';
        table.innerHTML = '<thead><tr><th>用户名</th><th>专属文件夹</th><th>VIP 等级</th><th>有效拉新</th><th>邀请码</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody></tbody>';
        const tbody = /** @type {HTMLElement} */ (table.querySelector('tbody'));

        for (const u of users) {
            const tr = document.createElement('tr');
            const statusText = u.enabled !== false ? '启用' : '已禁用';
            const vipTier = u.vip?.tier || 'VIP0';
            tr.innerHTML = `
              <td></td>
              <td><code></code></td>
              <td></td>
              <td></td>
              <td><code></code></td>
              <td></td>
              <td></td>
              <td class="us-actions"></td>
            `;
            const tds = tr.querySelectorAll('td');
            tds[0].textContent = u.displayName && u.displayName !== u.username ? `${u.username} (${u.displayName})` : u.username;
            tds[1].querySelector('code').textContent = u.homeDir;
            tds[2].textContent = `${vipTier} (${u.vip?.maxFiles ?? 15}/${u.vip?.cooldownSec ?? 15}s)`;
            tds[3].textContent = String(u.referralCount || 0);
            tds[4].querySelector('code').textContent = u.inviteCode || '-';
            tds[5].textContent = statusText;
            tds[6].textContent = formatDate(u.createdAt);

            const actionCell = tds[7];
            const refBtn = document.createElement('button');
            refBtn.type = 'button';
            refBtn.className = 'us-btn';
            refBtn.textContent = '调拉新';
            refBtn.addEventListener('click', async () => {
                const raw = prompt(`设置 ${u.username} 的有效拉新人数（0=VIP0, 1=VIP1, 4=VIP2, 9=VIP3）`, String(u.referralCount || 0));
                if (raw === null) return;
                const val = Number(raw);
                if (!Number.isInteger(val) || val < 0) {
                    showToast('请输入非负整数');
                    return;
                }
                const r = await fetch('/api/manage/users', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({ username: u.username, referralCount: val }),
                });
                if (!r.ok) showToast('调整失败');
                else {
                    showToast('已更新拉新人数与 VIP 等级', 'ok');
                    loadUsers();
                }
            });

            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'us-btn';
            toggleBtn.textContent = u.enabled !== false ? '禁用' : '启用';
            toggleBtn.addEventListener('click', async () => {
                await fetch('/api/manage/users', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({ username: u.username, enabled: u.enabled === false }),
                });
                loadUsers();
            });

            const pwdBtn = document.createElement('button');
            pwdBtn.type = 'button';
            pwdBtn.className = 'us-btn';
            pwdBtn.textContent = '改密';
            pwdBtn.addEventListener('click', async () => {
                const nextPwd = prompt(`为 ${u.username} 设置新密码（8-128位，含字母+数字，不含用户名，不重复近6次）`);
                if (!nextPwd) return;
                const pwdErr = validatePasswordInput(nextPwd, u.username);
                if (pwdErr) {
                    showToast(pwdErr, 'error');
                    return;
                }
                const r = await fetch('/api/manage/users', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({ username: u.username, password: nextPwd }),
                });
                const d = await r.json().catch(() => ({}));
                if (!r.ok) showToast(d.error || '改密失败', 'error');
                else showToast('密码已更新并吊销旧会话', 'ok');
            });

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'us-btn us-btn-danger';
            delBtn.textContent = '删除';
            delBtn.addEventListener('click', async () => {
                if (!confirm(`确认删除用户 ${u.username}？（已有文件将保留）`)) return;
                const r = await fetch(`/api/manage/users?username=${encodeURIComponent(u.username)}`, {
                    method: 'DELETE',
                    credentials: 'same-origin',
                });
                if (!r.ok) showToast('删除失败');
                else {
                    showToast('已删除用户', 'ok');
                    loadUsers();
                }
            });

            actionCell.append(refBtn, toggleBtn, pwdBtn, delBtn);
            tbody.appendChild(tr);
        }

        container.replaceChildren(table);
    }

    root.querySelector('#us-create-user-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const username = /** @type {HTMLInputElement} */ (root.querySelector('#us-new-username')).value.trim();
        const displayName = /** @type {HTMLInputElement} */ (root.querySelector('#us-new-display')).value.trim();
        const password = /** @type {HTMLInputElement} */ (root.querySelector('#us-new-password')).value;
        const userErr = validateUsernameInput(username);
        if (userErr) {
            showToast(userErr, 'error');
            return;
        }
        const pwdErr = validatePasswordInput(password, username);
        if (pwdErr) {
            showToast(pwdErr, 'error');
            return;
        }
        const r = await fetch('/api/manage/users', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ username, displayName, password }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
            showToast(d.error || '创建失败');
            return;
        }
        showToast(`已创建用户，专属文件夹：${d.user.homeDir}`, 'ok');
        /** @type {HTMLFormElement} */ (e.target).reset();
        loadUsers();
    });

    loadUsers();
}

function syncRoute() {
    if (typeof document === 'undefined') return;
    if (isUserLoginPath(location.pathname)) {
        mountTopBar();
        mountUserLoginPage();
        return;
    }
    if (isUserRegisterPath(location.pathname)) {
        mountTopBar();
        mountUserRegisterPage();
        return;
    }
    if (isMyFilesPath(location.pathname)) {
        mountTopBar();
        mountMyFilesPage();
        return;
    }
    if (isAdminUsersPath(location.pathname)) {
        mountTopBar();
        mountAdminUsersPage();
        return;
    }
    clearOverlayPages();
    mountTopBar();
    scheduleHomeFallbackCheck();
}

function boot() {
    installErrorCapture();
    installUploadInterceptor();
    const push = history.pushState;
    history.pushState = function () {
        const result = push.apply(this, arguments);
        syncRoute();
        return result;
    };
    const replace = history.replaceState;
    history.replaceState = function () {
        const result = replace.apply(this, arguments);
        syncRoute();
        return result;
    };
    window.addEventListener('popstate', syncRoute);
    syncRoute();
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
}
