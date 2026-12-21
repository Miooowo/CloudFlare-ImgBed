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
 * 检测页面上是否存在正在显示的全屏弹窗或遮罩（如公告弹窗、历史记录等），
 * 避免用户空间悬浮入口遮挡原生对话框
 * @param {{ querySelectorAll?: (selector: string) => Iterable<any> } | null | undefined} root
 * @returns {boolean}
 */
export function hasActiveBlockingOverlay(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return false;
    const nodes = root.querySelectorAll('.el-overlay, .el-dialog, .el-message-box, .history-container.active');
    for (const el of nodes) {
        if (!el || el.hidden) continue;
        if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true') continue;
        const style = el.style || {};
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
        if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
            try {
                const cs = window.getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0' || cs.pointerEvents === 'none') {
                    continue;
                }
            } catch {
                // ignore non-Element nodes in tests
            }
        }
        if (typeof el.getBoundingClientRect === 'function') {
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) continue;
        } else if (el.offsetWidth === 0 && el.offsetHeight === 0) {
            continue;
        }
        return true;
    }
    return false;
}

/**
 * 判断是否应当把主页上传目录自动切换到当前登录用户的专属目录
 * @param {{ currentValue?: string, homeDir?: string, defaultUploadFolder?: string, alreadySyncedForUser?: boolean }} [opts]
 * @returns {boolean}
 */
export function shouldAutoApplyUserFolder({
    currentValue = '',
    homeDir = '',
    defaultUploadFolder = '',
    alreadySyncedForUser = false,
} = {}) {
    const normalize = (v) => String(v || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const cleanHome = normalize(homeDir);
    if (!cleanHome) return false;
    const cleanCurrent = normalize(currentValue);
    if (cleanCurrent === cleanHome || cleanCurrent.startsWith(`${cleanHome}/`)) {
        return false;
    }
    if (!cleanCurrent) return true;
    if (!alreadySyncedForUser) return true;
    const cleanDefault = normalize(defaultUploadFolder);
    if (cleanDefault && cleanCurrent === cleanDefault) return true;
    if (cleanCurrent.startsWith('users/')) return true;
    return false;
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
  bottom: 32px;
  left: 32px;
  z-index: 40;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  transition: opacity 0.18s ease, transform 0.18s ease;
}
#user-space-bar.us-modal-hidden {
  opacity: 0 !important;
  pointer-events: none !important;
  transform: translateY(6px);
}
@media (max-width: 768px) {
  #user-space-bar {
    left: 16px;
    bottom: 56px;
  }
}
#us-trigger-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border-radius: 12px;
  border: 1px solid var(--glass-border, #c9cdd4);
  background: var(--glass-bg, hsla(0, 0%, 100%, 0.45));
  color: var(--el-text-color-regular, #4e5969);
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  backdrop-filter: blur(20px) saturate(1.4);
  -webkit-backdrop-filter: blur(20px) saturate(1.4);
  transition: border-color 0.2s ease, color 0.2s ease, transform 0.2s ease;
}
html.dark #us-trigger-btn {
  border-color: var(--glass-border, #34343a);
  background: var(--glass-bg, rgba(30, 30, 30, 0.5));
  color: var(--el-text-color-regular, #d4d4d8);
}
#us-trigger-btn:hover, #us-trigger-btn[aria-expanded="true"] {
  border-color: var(--glass-border-hover, #aeb4be);
  color: var(--el-text-color-primary, #1d2129);
}
html.dark #us-trigger-btn:hover, html.dark #us-trigger-btn[aria-expanded="true"] {
  border-color: var(--glass-border-hover, #4a4a52);
  color: var(--el-text-color-primary, #fafafa);
}
#us-trigger-btn svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  opacity: 0.9;
}
.us-trigger-sep {
  width: 1px;
  height: 12px;
  background: currentColor;
  opacity: 0.22;
}
#us-trigger-quota {
  font-size: 12px;
  opacity: 0.82;
  font-variant-numeric: tabular-nums;
}
#us-popover {
  position: absolute;
  left: 0;
  bottom: calc(100% + 10px);
  min-width: 224px;
  padding: 6px;
  border-radius: 12px;
  border: 1px solid var(--glass-border, #c9cdd4);
  background: var(--popper-bg-color, rgba(255, 255, 255, 0.92));
  color: var(--el-text-color-primary, #1d2129);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.12);
  backdrop-filter: blur(20px) saturate(1.4);
  -webkit-backdrop-filter: blur(20px) saturate(1.4);
}
html.dark #us-popover {
  border-color: var(--glass-border, #34343a);
  background: var(--popper-bg-color, rgba(22, 22, 24, 0.92));
  color: var(--el-text-color-primary, #fafafa);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);
}
#us-popover[hidden] {
  display: none !important;
}
.us-pop-head {
  padding: 8px 10px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e6eb);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
html.dark .us-pop-head {
  border-bottom-color: rgba(255, 255, 255, 0.08);
}
.us-pop-title {
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.us-pop-quota-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--el-text-color-secondary, #59636e);
}
html.dark .us-pop-quota-row {
  color: var(--el-text-color-secondary, #a1a1aa);
}
.us-pop-refresh {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.72;
  transition: opacity 0.15s ease, background 0.15s ease;
}
.us-pop-refresh:hover {
  opacity: 1;
  background: color-mix(in srgb, var(--primary-color, #2563eb) 12%, transparent);
}
.us-pop-refresh svg {
  width: 14px;
  height: 14px;
}
.us-pop-item {
  width: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--el-text-color-regular, #4e5969);
  font-size: 13px;
  text-decoration: none;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
html.dark .us-pop-item {
  color: var(--el-text-color-regular, #d4d4d8);
}
.us-pop-item svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  opacity: 0.85;
}
.us-pop-item:hover {
  background: color-mix(in srgb, var(--primary-color, #2563eb) 12%, transparent);
  color: var(--primary-color-accent, #3b82f6);
}
html.dark .us-pop-item:hover {
  background: color-mix(in srgb, var(--primary-color, #4a5d9b) 20%, transparent);
  color: var(--primary-color-accent, #6f82c2);
}
.us-pop-item.us-pop-danger:hover {
  background: rgba(220, 38, 38, 0.1);
  color: #dc2626;
}
html.dark .us-pop-item.us-pop-danger:hover {
  background: rgba(248, 113, 113, 0.14);
  color: #f87171;
}
#user-space-toast {
  position: fixed;
  top: 20px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2200;
  padding: 10px 18px;
  border-radius: 10px;
  font-size: 13px;
  color: var(--el-text-color-primary, #1d2129);
  background: var(--glass-bg, rgba(255, 255, 255, 0.88));
  border: 1px solid var(--glass-border, #c9cdd4);
  border-left: 3px solid #dc2626;
  backdrop-filter: blur(20px) saturate(1.4);
  -webkit-backdrop-filter: blur(20px) saturate(1.4);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.1);
  max-width: min(90vw, 380px);
}
html.dark #user-space-toast {
  color: var(--el-text-color-primary, #fafafa);
  background: var(--glass-bg, rgba(30, 30, 30, 0.78));
  border-color: var(--glass-border, #34343a);
  border-left-color: #f87171;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36);
}
#user-space-toast[data-kind="ok"] {
  border-left-color: #16a34a;
}
html.dark #user-space-toast[data-kind="ok"] {
  border-left-color: #4ade80;
}
#user-space-fallback {
  position: fixed;
  inset: 0;
  z-index: 940;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--bg-color, #f5f5f7);
  color: var(--el-text-color-primary, #1d2129);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
html.dark #user-space-fallback {
  background: var(--bg-color, #0f0f0f);
  color: var(--el-text-color-primary, #fafafa);
}
#user-space-fallback .us-fallback-card {
  max-width: 420px;
  width: 100%;
  background: var(--dialog-bg-color, #fff);
  border: 1px solid var(--glass-border, #e5e6eb);
  border-radius: 14px;
  padding: 24px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.04);
}
html.dark #user-space-fallback .us-fallback-card {
  background: var(--dialog-bg-color, #161618);
  border-color: var(--glass-border, #2a2a2e);
  box-shadow: none;
}
#user-space-fallback pre {
  margin: 12px 0;
  padding: 10px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  background: var(--el-fill-color-lighter, #f7f8fa);
  border: 1px solid var(--el-border-color-lighter, #e5e6eb);
  max-height: 140px;
  overflow: auto;
}
html.dark #user-space-fallback pre {
  background: var(--el-fill-color-lighter, #18181b);
  border-color: #2a2a2e;
}
.us-page {
  position: fixed;
  inset: 0;
  z-index: 980;
  overflow: auto;
  padding: 24px clamp(16px, 4vw, 40px) 48px;
  background: var(--bg-color, #f5f5f7);
  color: var(--el-text-color-primary, #1d2129);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
html.dark .us-page {
  background: var(--bg-color, #0f0f0f);
  color: var(--el-text-color-primary, #fafafa);
}
.us-shell {
  max-width: 1080px;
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
  gap: 10px;
  flex-wrap: wrap;
}
.us-title {
  font-size: 20px;
  font-weight: 650;
  letter-spacing: -0.01em;
  margin: 0;
}
.us-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  background: var(--el-color-primary-light-9, #eff6ff);
  border: 1px solid color-mix(in srgb, var(--primary-color, #2563eb) 28%, transparent);
  color: var(--primary-color, #2563eb);
}
html.dark .us-badge {
  background: var(--el-color-primary-light-9, #1c2030);
  border-color: color-mix(in srgb, var(--primary-color, #4a5d9b) 42%, transparent);
  color: var(--primary-color-accent, #6f82c2);
}
.us-card {
  background: var(--dialog-bg-color, #fff);
  border: 1px solid var(--glass-border, #e5e6eb);
  border-radius: 14px;
  padding: 20px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.04);
  margin-bottom: 16px;
}
html.dark .us-card {
  background: var(--dialog-bg-color, #161618);
  border-color: var(--glass-border, #2a2a2e);
  box-shadow: none;
}
.us-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.us-input {
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid var(--glass-border, #c9cdd4);
  background: var(--el-fill-color-lighter, #f7f8fa);
  color: var(--el-text-color-primary, #1d2129);
  font-size: 14px;
  outline: none;
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}
html.dark .us-input {
  border-color: var(--glass-border, #34343a);
  background: var(--el-fill-color-lighter, #18181b);
  color: var(--el-text-color-primary, #fafafa);
}
.us-input:focus {
  border-color: var(--primary-color-accent, #3b82f6);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary-color, #2563eb) 18%, transparent);
}
html.dark .us-input:focus {
  border-color: var(--primary-color-accent, #6f82c2);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary-color, #4a5d9b) 28%, transparent);
}
.us-btn {
  padding: 8px 14px;
  border-radius: 10px;
  border: 1px solid var(--glass-border, #c9cdd4);
  background: transparent;
  color: var(--el-text-color-regular, #4e5969);
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: border-color 0.16s ease, background 0.16s ease, color 0.16s ease;
}
html.dark .us-btn {
  border-color: var(--glass-border, #34343a);
  color: var(--el-text-color-regular, #d4d4d8);
}
.us-btn:hover {
  border-color: var(--glass-border-hover, #aeb4be);
  background: color-mix(in srgb, var(--primary-color, #2563eb) 8%, transparent);
  color: var(--el-text-color-primary, #1d2129);
}
html.dark .us-btn:hover {
  border-color: var(--glass-border-hover, #4a4a52);
  background: color-mix(in srgb, var(--primary-color, #4a5d9b) 16%, transparent);
  color: var(--el-text-color-primary, #fafafa);
}
.us-btn-primary {
  background: var(--primary-color, #2563eb);
  color: #ffffff;
  border-color: transparent;
  font-weight: 500;
}
html.dark .us-btn-primary {
  background: var(--primary-color, #4a5d9b);
  color: #ffffff;
  border-color: transparent;
}
.us-btn-primary:hover {
  background: var(--primary-color-accent, #3b82f6);
  border-color: transparent;
  color: #ffffff;
}
html.dark .us-btn-primary:hover {
  background: var(--primary-color-accent, #6f82c2);
  border-color: transparent;
  color: #ffffff;
}
.us-btn-danger {
  background: rgba(220, 38, 38, 0.08);
  color: #dc2626;
  border-color: rgba(220, 38, 38, 0.28);
}
.us-btn-danger:hover {
  background: rgba(220, 38, 38, 0.14);
  border-color: rgba(220, 38, 38, 0.45);
  color: #dc2626;
}
html.dark .us-btn-danger {
  background: rgba(248, 113, 113, 0.12);
  color: #f87171;
  border-color: rgba(248, 113, 113, 0.32);
}
html.dark .us-btn-danger:hover {
  background: rgba(248, 113, 113, 0.2);
  border-color: rgba(248, 113, 113, 0.5);
  color: #fca5a5;
}
.us-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 14px;
}
.us-file-card {
  background: var(--el-fill-color-lighter, #f7f8fa);
  border: 1px solid var(--el-border-color-lighter, #e5e6eb);
  border-radius: 12px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
html.dark .us-file-card {
  background: var(--el-fill-color-lighter, #18181b);
  border-color: #2a2a2e;
}
.us-thumb {
  width: 100%;
  height: 140px;
  object-fit: cover;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.12);
}
.us-file-name {
  font-size: 13px;
  font-weight: 600;
  word-break: break-all;
}
.us-file-meta {
  font-size: 11px;
  color: var(--el-text-color-secondary, #59636e);
  word-break: break-all;
}
html.dark .us-file-meta {
  color: var(--el-text-color-secondary, #a1a1aa);
}
.us-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.us-actions .us-btn {
  padding: 4px 8px;
  font-size: 12px;
  border-radius: 8px;
}
.us-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.us-table th, .us-table td {
  text-align: left;
  padding: 10px 8px;
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e6eb);
}
html.dark .us-table th, html.dark .us-table td {
  border-bottom-color: rgba(255, 255, 255, 0.08);
}
.us-login-box {
  max-width: 400px;
  margin: 8vh auto 0;
  padding: 24px;
}
.us-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 14px;
  font-size: 13px;
  color: var(--el-text-color-regular, #4e5969);
}
html.dark .us-field {
  color: var(--el-text-color-regular, #d4d4d8);
}
.us-hint {
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary, #59636e);
}
html.dark .us-hint {
  color: var(--el-text-color-secondary, #a1a1aa);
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
 * 生成触发按钮上的紧凑额度/冷却文案
 * @param {any} quota
 * @param {number} [now=Date.now()]
 * @returns {string}
 */
function formatCompactQuota(quota, now = Date.now()) {
    if (!quota || typeof quota !== 'object') return '';
    if (quota.exempt || quota.tier === 'admin') return '无限';
    const cooldownUntil = Number(quota.cooldownUntil) || 0;
    const liveRetry = cooldownUntil > now
        ? Math.max(1, Math.ceil((cooldownUntil - now) / 1000))
        : (Number(quota.retryAfterSec) > 0 && cooldownUntil === 0 ? Math.ceil(Number(quota.retryAfterSec)) : 0);
    if (liveRetry > 0) return `冷却 ${liveRetry}s`;
    const maxFiles = Number(quota.maxFiles) || 1;
    const remaining = quota.remaining !== undefined && quota.remaining !== null
        ? Math.max(0, Math.min(maxFiles, Number(quota.remaining)))
        : maxFiles;
    return `${remaining}/${maxFiles}`;
}

/**
 * 定时刷新额度徽章与触发按钮上的冷却倒计时
 * @param {HTMLElement} badge
 */
function startQuotaCountdown(badge) {
    stopQuotaTimer();
    const render = () => {
        const now = Date.now();
        badge.textContent = formatCooldownLabel(cachedQuota, now);
        const triggerQuota = document.getElementById('us-trigger-quota');
        if (triggerQuota) {
            triggerQuota.textContent = formatCompactQuota(cachedQuota, now);
        }
        if (!cachedQuota || cachedQuota.exempt) {
            stopQuotaTimer();
            return;
        }
        const until = Number(cachedQuota.cooldownUntil) || 0;
        if (until > 0 && now >= until) {
            cachedQuota = {
                ...cachedQuota,
                remaining: cachedQuota.maxFiles,
                cooldownUntil: 0,
                retryAfterSec: 0,
            };
            const refreshedNow = Date.now();
            badge.textContent = formatCooldownLabel(cachedQuota, refreshedNow);
            if (triggerQuota) {
                triggerQuota.textContent = formatCompactQuota(cachedQuota, refreshedNow);
            }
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

const FOLDER_SYNC_KEY = 'us_folder_synced_user';
/** @type {MutationObserver | null} */
let folderObserver = null;
/** @type {number[]} */
let folderTimers = [];

function stopFolderObserver() {
    if (folderObserver) {
        folderObserver.disconnect();
        folderObserver = null;
    }
    for (const id of folderTimers) {
        clearTimeout(id);
    }
    folderTimers = [];
}

/**
 * 归一化为带前导斜杠的目录格式（与 Vue 的 handleUploadFolderInput 保持一致）
 * @param {string} homeDir
 * @returns {string}
 */
function formatLeadingSlashFolder(homeDir) {
    const clean = String(homeDir || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    return clean ? `/${clean}` : '';
}

/**
 * 安全读取 sessionStorage 中已同步过的用户名
 * @returns {string}
 */
function getSyncedFolderUser() {
    try {
        return sessionStorage.getItem(FOLDER_SYNC_KEY) || '';
    } catch {
        return '';
    }
}

/**
 * @param {string} username
 */
function setSyncedFolderUser(username) {
    try {
        if (username) sessionStorage.setItem(FOLDER_SYNC_KEY, username);
        else sessionStorage.removeItem(FOLDER_SYNC_KEY);
    } catch {
        // ignore storage errors in privacy mode
    }
}

/**
 * @param {HTMLInputElement} input
 * @param {string} value
 */
function setNativeInputValue(input, value) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (descriptor && typeof descriptor.set === 'function') {
        descriptor.set.call(input, value);
    } else {
        input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * @returns {HTMLInputElement | null}
 */
function findHomepageFolderInput() {
    if (typeof document === 'undefined') return null;
    const selectors = [
        '.upload-folder input',
        '.inner-folder-input input',
        'input[placeholder*="目录"]',
        'input[placeholder*="folder" i]',
        'input[name="uploadFolder"]',
    ];
    for (const sel of selectors) {
        const el = /** @type {HTMLInputElement | null} */ (document.querySelector(sel));
        if (el) return el;
    }
    return null;
}

/**
 * @param {string} target
 */
function writeStoredUploadFolder(target) {
    try {
        localStorage.setItem('uploadFolder', target);
    } catch {
        // ignore storage errors
    }
    try {
        const rawVuex = localStorage.getItem('vuex');
        if (rawVuex) {
            const parsed = JSON.parse(rawVuex);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                parsed.uploadFolder = target;
                localStorage.setItem('vuex', JSON.stringify(parsed));
            }
        }
    } catch {
        // ignore malformed vuex cache
    }
}

/**
 * @returns {string}
 */
function readStoredUploadFolder() {
    try {
        const direct = localStorage.getItem('uploadFolder');
        if (direct) return direct;
    } catch {
        // ignore
    }
    try {
        const rawVuex = localStorage.getItem('vuex');
        if (rawVuex) {
            const parsed = JSON.parse(rawVuex);
            if (parsed && typeof parsed === 'object' && typeof parsed.uploadFolder === 'string') {
                return parsed.uploadFolder;
            }
        }
    } catch {
        // ignore
    }
    return '';
}

/**
 * 将登录用户的专属目录写入 localStorage/vuex，确保 Vue 初始化或切回主页时自动生效
 * @param {string} homeDir
 * @param {string} username
 * @param {boolean} [force=false]
 * @param {string} [defaultUploadFolder='']
 */
function syncStoredUploadFolder(homeDir, username, force = false, defaultUploadFolder = '') {
    const target = formatLeadingSlashFolder(homeDir);
    if (!target) return;
    const alreadySyncedForUser = Boolean(username && getSyncedFolderUser() === username);
    const currentStored = readStoredUploadFolder();
    if (
        force
        || shouldAutoApplyUserFolder({
            currentValue: currentStored,
            homeDir,
            defaultUploadFolder,
            alreadySyncedForUser,
        })
    ) {
        writeStoredUploadFolder(target);
    }
}

/**
 * 退出登录时清理仍指向该用户专属目录的缓存与输入框，防止访客误撞 403
 * @param {string} homeDir
 */
function clearUserUploadFolderOnLogout(homeDir) {
    stopFolderObserver();
    setSyncedFolderUser('');
    const normalize = (v) => String(v || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const cleanHome = normalize(homeDir);
    const isInsideHome = (val) => {
        const clean = normalize(val);
        return Boolean(cleanHome && (clean === cleanHome || clean.startsWith(`${cleanHome}/`)));
    };
    if (isInsideHome(readStoredUploadFolder())) {
        writeStoredUploadFolder('');
    }
    const input = findHomepageFolderInput();
    if (input && isInsideHome(input.value)) {
        setNativeInputValue(input, '');
    }
}

/**
 * 在主页可靠地将登录用户的专属文件夹应用到上传目录输入框
 * @param {string} homeDir
 * @param {{ username?: string }} [options={}]
 */
async function prefillHomepageFolder(homeDir, options = {}) {
    if (typeof document === 'undefined' || !homeDir) return;
    stopFolderObserver();
    const target = formatLeadingSlashFolder(homeDir);
    if (!target) return;
    const username = options.username || '';
    const userConfig = await getUserConfig();
    const defaultUploadFolder = String(userConfig?.defaultUploadFolder || '');

    const applyIfNeeded = () => {
        const input = findHomepageFolderInput();
        if (!input) return false;
        const alreadySyncedForUser = Boolean(username && getSyncedFolderUser() === username);
        if (
            shouldAutoApplyUserFolder({
                currentValue: input.value,
                homeDir,
                defaultUploadFolder,
                alreadySyncedForUser,
            })
        ) {
            setNativeInputValue(input, target);
            writeStoredUploadFolder(target);
            if (username) setSyncedFolderUser(username);
        } else if (username && !alreadySyncedForUser) {
            // 当前输入框已在自己的专属目录或其子目录内，标记已完成首轮同步
            setSyncedFolderUser(username);
        }
        return true;
    };

    syncStoredUploadFolder(homeDir, username, false, defaultUploadFolder);
    const appliedNow = applyIfNeeded();

    const app = document.getElementById('app');
    if (app && typeof MutationObserver !== 'undefined' && !appliedNow) {
        folderObserver = new MutationObserver(() => {
            if (applyIfNeeded()) {
                if (folderObserver) {
                    folderObserver.disconnect();
                    folderObserver = null;
                }
            }
        });
        folderObserver.observe(app, { childList: true, subtree: true });
        folderTimers.push(window.setTimeout(() => {
            if (folderObserver) {
                folderObserver.disconnect();
                folderObserver = null;
            }
        }, 6000));
    }

    // 防止 Vue 在 UploadHome.mounted() 里用 userConfig.defaultUploadFolder 晚一步覆盖已填入的专属目录
    for (const delay of [150, 600]) {
        folderTimers.push(window.setTimeout(() => {
            if (cachedSession?.valid && cachedSession?.authType === 'user') {
                applyIfNeeded();
            }
        }, delay));
    }
}

const US_ICONS = {
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"></path></svg>',
    login: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path><polyline points="10 17 15 12 10 7"></polyline><line x1="15" y1="12" x2="3" y2="12"></line></svg>',
    register: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><line x1="20" y1="8" x2="20" y2="14"></line><line x1="23" y1="11" x2="17" y2="11"></line></svg>',
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"></path></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>',
};

/** @type {MutationObserver | null} */
let modalObserver = null;
/** @type {number | null} */
let modalSyncRaf = null;
let popoverDismissBound = false;

function closeUserPopover() {
    const pop = document.getElementById('us-popover');
    const trigger = document.getElementById('us-trigger-btn');
    if (pop) pop.hidden = true;
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function syncModalVisibility() {
    if (typeof document === 'undefined') return;
    const bar = document.getElementById('user-space-bar');
    if (!bar) return;
    const blocked = hasActiveBlockingOverlay(document);
    bar.classList.toggle('us-modal-hidden', blocked);
    if (blocked) closeUserPopover();
}

function installModalObserver() {
    if (typeof document === 'undefined' || !document.body) return;
    if (!popoverDismissBound) {
        popoverDismissBound = true;
        document.addEventListener('click', (event) => {
            const bar = document.getElementById('user-space-bar');
            if (!bar) return;
            const target = /** @type {Node | null} */ (event.target);
            if (target && !bar.contains(target)) {
                closeUserPopover();
            }
        });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') closeUserPopover();
        });
    }
    if (modalObserver || typeof MutationObserver === 'undefined') return;
    modalObserver = new MutationObserver(() => {
        if (modalSyncRaf !== null) return;
        modalSyncRaf = requestAnimationFrame(() => {
            modalSyncRaf = null;
            syncModalVisibility();
        });
    });
    modalObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'aria-hidden'],
    });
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
        closeUserPopover();
        document.getElementById('user-space-bar')?.remove();
        return;
    }
    ensureStyle();
    installModalObserver();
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

    const isNamedUser = Boolean(session.valid && session.authType === 'user' && session.user?.homeDir);
    const isAdmin = Boolean(session.valid && session.authType === 'admin');

    // 紧凑磨砂触发按钮（左下角对称于右侧工具栏）
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.id = 'us-trigger-btn';
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', 'us-popover');
    trigger.innerHTML = isAdmin ? US_ICONS.shield : US_ICONS.user;

    const triggerLabel = document.createElement('span');
    triggerLabel.textContent = isNamedUser
        ? session.user.username
        : (isAdmin ? '管理' : '登录');
    trigger.appendChild(triggerLabel);

    if (session.uploadQuota) {
        const sep = document.createElement('span');
        sep.className = 'us-trigger-sep';
        sep.setAttribute('aria-hidden', 'true');
        const compactQuota = document.createElement('span');
        compactQuota.id = 'us-trigger-quota';
        compactQuota.textContent = formatCompactQuota(session.uploadQuota, Date.now());
        trigger.append(sep, compactQuota);
    }

    // 向上展开的磨砂菜单面板
    const popover = document.createElement('div');
    popover.id = 'us-popover';
    popover.hidden = true;

    const head = document.createElement('div');
    head.className = 'us-pop-head';
    const titleRow = document.createElement('div');
    titleRow.className = 'us-pop-title';
    const identitySpan = document.createElement('span');
    identitySpan.textContent = isNamedUser
        ? `${session.user.username} · ${session.user?.vip?.tier || 'VIP0'}`
        : (isAdmin ? '管理员' : '访客模式');
    titleRow.appendChild(identitySpan);
    head.appendChild(titleRow);

    if (session.uploadQuota) {
        const quotaRow = document.createElement('div');
        quotaRow.className = 'us-pop-quota-row';
        const quotaBadge = document.createElement('span');
        quotaBadge.id = 'us-quota-badge';
        const refreshBtn = document.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.className = 'us-pop-refresh';
        refreshBtn.title = '刷新上传额度';
        refreshBtn.setAttribute('aria-label', '刷新上传额度');
        refreshBtn.innerHTML = US_ICONS.refresh;
        refreshBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            refreshQuota();
        });
        quotaRow.append(quotaBadge, refreshBtn);
        head.appendChild(quotaRow);
        startQuotaCountdown(quotaBadge);
    }
    popover.appendChild(head);

    /**
     * @param {string} href
     * @param {string} label
     * @param {string} iconSvg
     */
    const addNavItem = (href, label, iconSvg) => {
        const link = document.createElement('a');
        link.className = 'us-pop-item';
        link.href = href;
        link.innerHTML = iconSvg;
        const text = document.createElement('span');
        text.textContent = label;
        link.appendChild(text);
        link.addEventListener('click', (e) => {
            e.preventDefault();
            closeUserPopover();
            navigateToOverlay(href);
        });
        popover.appendChild(link);
    };

    if (isNamedUser) {
        addNavItem('/my-files', '我的文件', US_ICONS.folder);

        const logoutBtn = document.createElement('button');
        logoutBtn.type = 'button';
        logoutBtn.className = 'us-pop-item us-pop-danger';
        logoutBtn.innerHTML = US_ICONS.logout;
        const logoutText = document.createElement('span');
        logoutText.textContent = '退出登录';
        logoutBtn.appendChild(logoutText);
        logoutBtn.addEventListener('click', async () => {
            closeUserPopover();
            const prevHomeDir = session.user.homeDir;
            await fetch('/api/auth/logout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ authType: 'user' }),
            });
            cachedSession = null;
            cachedQuota = null;
            clearUserUploadFolderOnLogout(prevHomeDir);
            showToast('已退出登录', 'ok');
            mountTopBar();
        });
        popover.appendChild(logoutBtn);

        prefillHomepageFolder(session.user.homeDir, { username: session.user.username });
    } else if (isAdmin) {
        addNavItem('/admin-users', '用户管理', US_ICONS.shield);
    } else {
        addNavItem('/user-login', '用户登录', US_ICONS.login);
        if (session.registrationMode !== 'closed') {
            addNavItem('/user-register', '注册账号', US_ICONS.register);
        }
    }

    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextOpen = popover.hidden;
        popover.hidden = !nextOpen;
        trigger.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    });

    bar.append(popover, trigger);
    syncModalVisibility();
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
            setSyncedFolderUser('');
            syncStoredUploadFolder(data.user.homeDir, data.user.username, true);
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
            setSyncedFolderUser('');
            syncStoredUploadFolder(data.user.homeDir, data.user.username, true);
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
        clearUserUploadFolderOnLogout(user.homeDir);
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
