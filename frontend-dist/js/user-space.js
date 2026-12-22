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
 * 生成专属目录内面包屑导航节点
 * @param {string} homeDir
 * @param {string} currentDir
 * @returns {Array<{ label: string, path: string }>}
 */
export function buildFolderBreadcrumbs(homeDir, currentDir) {
    const normalize = (v) => String(v || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const home = normalize(homeDir);
    if (!home) return [];
    const current = normalize(currentDir) || home;
    const crumbs = [{ label: '我的根目录', path: home }];
    if (current === home || !current.startsWith(`${home}/`)) {
        return crumbs;
    }
    const rest = current.slice(home.length + 1).split('/').filter(Boolean);
    let acc = home;
    for (const seg of rest) {
        acc = `${acc}/${seg}`;
        crumbs.push({ label: seg, path: acc });
    }
    return crumbs;
}

/**
 * 按指定规则对文件列表排序（纯函数，不修改原数组）
 * @param {any[]} files
 * @param {'newest' | 'oldest' | 'name_asc' | 'name_desc' | 'size_desc' | 'size_asc'} [sortBy='newest']
 * @returns {any[]}
 */
export function sortUserFiles(files, sortBy = 'newest') {
    if (!Array.isArray(files)) return [];
    const list = [...files];
    const getName = (item) => String(item?.metadata?.FileName || item?.name?.split('/').pop() || '').toLowerCase();
    const getTime = (item) => Number(item?.metadata?.TimeStamp || item?.metadata?.UploadTimestamp || 0);
    const getSize = (item) => {
        const raw = Number(item?.metadata?.FileSize);
        return Number.isFinite(raw) ? raw : 0;
    };
    list.sort((a, b) => {
        switch (sortBy) {
            case 'oldest':
                return getTime(a) - getTime(b);
            case 'name_asc':
                return getName(a).localeCompare(getName(b));
            case 'name_desc':
                return getName(b).localeCompare(getName(a));
            case 'size_desc':
                return getSize(b) - getSize(a);
            case 'size_asc':
                return getSize(a) - getSize(b);
            case 'newest':
            default:
                return getTime(b) - getTime(a);
        }
    });
    return list;
}

/**
 * 生成不同格式的图片/文件外链
 * @param {string} url
 * @param {string} fileName
 * @param {'url' | 'md' | 'html' | 'bbcode'} [mode='url']
 * @returns {string}
 */
export function formatLinkByMode(url, fileName, mode = 'url') {
    const safeUrl = String(url || '');
    const safeName = String(fileName || 'file');
    switch (mode) {
        case 'md':
            return `![${safeName}](${safeUrl})`;
        case 'html':
            return `<img src="${safeUrl}" alt="${safeName.replace(/"/g, '&quot;')}" />`;
        case 'bbcode':
            return `[img]${safeUrl}[/img]`;
        case 'url':
        default:
            return safeUrl;
    }
}

/**
 * 拆分完整文件路径为锁定目录前缀、文件名主体与扩展名
 * @param {string} fileId
 * @returns {{ dirPrefix: string, fileName: string, stem: string, ext: string }}
 */
export function splitRenameTarget(fileId) {
    const clean = String(fileId || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const slashIdx = clean.lastIndexOf('/');
    const dirPrefix = slashIdx >= 0 ? clean.slice(0, slashIdx + 1) : '';
    const fileName = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;
    const dotIdx = fileName.lastIndexOf('.');
    if (dotIdx > 0 && dotIdx < fileName.length - 1) {
        return {
            dirPrefix,
            fileName,
            stem: fileName.slice(0, dotIdx),
            ext: fileName.slice(dotIdx),
        };
    }
    return {
        dirPrefix,
        fileName,
        stem: fileName,
        ext: '',
    };
}

/**
 * 校验重命名输入的文件名（不含目录分隔符与路径穿越）
 * @param {string} rawName
 * @returns {string | null}
 */
export function validateRenameFilename(rawName) {
    const name = String(rawName || '').trim();
    if (!name) return '文件名不能为空';
    if (name.includes('/') || name.includes('\\')) return '文件名不能包含 / 或 \\';
    if (name.includes('\0')) return '文件名包含非法字符';
    if (name === '.' || name === '..' || name.includes('..')) return '文件名不能包含 ..';
    if (name.length > 180) return '文件名过长（最多 180 个字符）';
    return null;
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
.us-table-wrap {
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.us-table th {
  white-space: nowrap;
  font-weight: 600;
  font-size: 12px;
  color: var(--el-text-color-secondary, #59636e);
}
html.dark .us-table th {
  color: var(--el-text-color-secondary, #a1a1aa);
}
.us-table td {
  vertical-align: middle;
}
.us-provider-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.us-provider-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  border: 1px solid var(--el-border-color-lighter, #e5e6eb);
  background: var(--el-fill-color-lighter, #f2f3f5);
  color: var(--el-text-color-regular, #4e5969);
  white-space: nowrap;
}
html.dark .us-provider-pill {
  border-color: rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.06);
  color: var(--el-text-color-regular, #d4d4d8);
}
.us-provider-pill svg {
  width: 12px;
  height: 12px;
}
.us-oauth-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 16px 0 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary, #59636e);
}
.us-oauth-divider::before,
.us-oauth-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--el-border-color-lighter, #e5e6eb);
}
html.dark .us-oauth-divider::before,
html.dark .us-oauth-divider::after {
  background: rgba(255, 255, 255, 0.1);
}
.us-oauth-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.us-oauth-btn {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 10px 8px;
  border-radius: 10px;
  border: 1px solid var(--glass-border, #d8dce3);
  background: var(--el-fill-color-lighter, rgba(255, 255, 255, 0.55));
  color: var(--el-text-color-primary, #1d2129);
  font-size: 12px;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease, transform 0.12s ease;
}
html.dark .us-oauth-btn {
  border-color: var(--glass-border, #34343a);
  background: rgba(255, 255, 255, 0.04);
  color: var(--el-text-color-primary, #fafafa);
}
.us-oauth-btn:hover:not([aria-disabled="true"]) {
  border-color: var(--primary-color, #2563eb);
  background: color-mix(in srgb, var(--primary-color, #2563eb) 10%, transparent);
  transform: translateY(-1px);
}
.us-oauth-btn[aria-disabled="true"] {
  opacity: 0.52;
  cursor: not-allowed;
}
.us-oauth-btn svg {
  width: 18px;
  height: 18px;
}
.us-oauth-sub {
  font-size: 10px;
  font-weight: 400;
  color: var(--el-text-color-secondary, #86909c);
}
.us-fm-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.us-vip-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 16px;
}
.us-breadcrumb {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.us-crumb {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--el-text-color-regular, #4e5969);
  font-size: 13px;
  cursor: pointer;
}
html.dark .us-crumb {
  color: var(--el-text-color-regular, #d4d4d8);
}
.us-crumb:hover {
  background: color-mix(in srgb, var(--primary-color, #2563eb) 10%, transparent);
  color: var(--primary-color, #2563eb);
}
.us-crumb.is-current {
  font-weight: 600;
  color: var(--el-text-color-primary, #1d2129);
  background: var(--el-fill-color-lighter, #f2f3f5);
  cursor: default;
}
html.dark .us-crumb.is-current {
  color: #fafafa;
  background: rgba(255, 255, 255, 0.08);
}
.us-crumb-sep {
  opacity: 0.45;
  font-size: 12px;
}
.us-fm-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.us-fm-toolbar-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.us-view-toggle {
  display: inline-flex;
  border: 1px solid var(--glass-border, #d8dce3);
  border-radius: 9px;
  overflow: hidden;
}
html.dark .us-view-toggle {
  border-color: var(--glass-border, #34343a);
}
.us-view-toggle button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border: 0;
  background: transparent;
  color: var(--el-text-color-secondary, #59636e);
  font-size: 12px;
  cursor: pointer;
}
html.dark .us-view-toggle button {
  color: var(--el-text-color-secondary, #a1a1aa);
}
.us-view-toggle button.is-active {
  background: var(--primary-color, #2563eb);
  color: #ffffff;
}
html.dark .us-view-toggle button.is-active {
  background: var(--primary-color, #4a5d9b);
  color: #ffffff;
}
.us-view-toggle svg {
  width: 14px;
  height: 14px;
}
.us-batch-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--primary-color, #2563eb) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--primary-color, #2563eb) 22%, transparent);
  font-size: 12px;
}
.us-dirs-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(165px, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.us-dir-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--el-border-color-lighter, #e5e6eb);
  background: var(--el-fill-color-lighter, #f7f8fa);
  color: var(--el-text-color-primary, #1d2129);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, transform 0.12s ease;
}
html.dark .us-dir-card {
  background: rgba(255, 255, 255, 0.04);
  border-color: rgba(255, 255, 255, 0.09);
  color: #f4f4f5;
}
.us-dir-card:hover {
  border-color: var(--primary-color, #2563eb);
  transform: translateY(-1px);
}
.us-dir-card span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.us-dir-card svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  color: var(--primary-color, #3b82f6);
}
.us-fm-dropzone {
  position: relative;
  border-radius: 14px;
  transition: box-shadow 0.15s ease, border-color 0.15s ease;
}
.us-fm-dropzone.is-dragover {
  outline: 2px dashed var(--primary-color, #2563eb);
  outline-offset: -4px;
  background: color-mix(in srgb, var(--primary-color, #2563eb) 6%, transparent);
}
.us-fm-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(216px, 1fr));
  gap: 14px;
}
.us-fm-card {
  position: relative;
  border-radius: 12px;
  border: 1px solid var(--el-border-color-lighter, #e5e6eb);
  background: var(--el-fill-color-lighter, #f7f8fa);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.12s ease;
}
html.dark .us-fm-card {
  background: #18181b;
  border-color: #2a2a2e;
}
.us-fm-card:hover {
  border-color: var(--glass-border-hover, #aeb4be);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.08);
  transform: translateY(-1px);
}
html.dark .us-fm-card:hover {
  border-color: #4a4a52;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.35);
}
.us-fm-card.is-selected {
  border-color: var(--primary-color, #2563eb);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary-color, #2563eb) 28%, transparent);
}
.us-fm-cover {
  position: relative;
  aspect-ratio: 16 / 10;
  background: rgba(128, 128, 128, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  cursor: pointer;
}
.us-fm-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.2s ease;
}
.us-fm-card:hover .us-fm-cover img {
  transform: scale(1.03);
}
.us-fm-cover-fallback {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--el-text-color-secondary, #6b7280);
  text-transform: uppercase;
}
.us-fm-check {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 2;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.86);
  backdrop-filter: blur(6px);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15);
  cursor: pointer;
}
html.dark .us-fm-check {
  background: rgba(24, 24, 27, 0.82);
}
.us-fm-check input {
  width: 14px;
  height: 14px;
  cursor: pointer;
  margin: 0;
}
.us-fm-type-tag {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  background: rgba(15, 23, 42, 0.62);
  color: #f8fafc;
  backdrop-filter: blur(6px);
}
.us-fm-body {
  padding: 10px 11px 11px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.us-fm-title {
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.us-fm-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
  color: var(--el-text-color-secondary, #59636e);
}
html.dark .us-fm-meta {
  color: var(--el-text-color-secondary, #a1a1aa);
}
.us-fm-actions {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
  margin-top: 2px;
}
.us-fm-actions .us-btn {
  padding: 5px 4px;
  font-size: 11px;
  border-radius: 7px;
  text-align: center;
  justify-content: center;
}
.us-fm-list-thumb {
  width: 44px;
  height: 36px;
  border-radius: 6px;
  object-fit: cover;
  background: rgba(128, 128, 128, 0.12);
  cursor: pointer;
  display: block;
}
.us-fm-list-thumb-empty {
  width: 44px;
  height: 36px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(128, 128, 128, 0.12);
  font-size: 10px;
  font-weight: 600;
  color: var(--el-text-color-secondary, #6b7280);
  cursor: pointer;
}
.us-pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter, #e5e6eb);
  font-size: 12px;
  color: var(--el-text-color-secondary, #59636e);
}
html.dark .us-pagination {
  border-top-color: rgba(255, 255, 255, 0.08);
  color: var(--el-text-color-secondary, #a1a1aa);
}
.us-lightbox {
  position: fixed;
  inset: 0;
  z-index: 2100;
  background: rgba(10, 10, 14, 0.82);
  backdrop-filter: blur(10px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.us-lightbox-panel {
  width: min(920px, 100%);
  max-height: 92vh;
  overflow: auto;
  background: var(--el-bg-color, #ffffff);
  color: var(--el-text-color-primary, #1d2129);
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
html.dark .us-lightbox-panel {
  background: #141418;
  color: #f4f4f5;
}
.us-lightbox-stage {
  background: rgba(128, 128, 128, 0.1);
  border-radius: 12px;
  min-height: 220px;
  max-height: 58vh;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.us-lightbox-stage img,
.us-lightbox-stage video {
  max-width: 100%;
  max-height: 58vh;
  object-fit: contain;
}
.us-empty-state {
  text-align: center;
  padding: 40px 16px;
  color: var(--el-text-color-secondary, #59636e);
  font-size: 13px;
}
.us-bind-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--el-border-color-lighter, #e5e6eb);
}
html.dark .us-bind-row {
  border-color: rgba(255, 255, 255, 0.08);
}
@media (max-width: 640px) {
  .us-fm-grid {
    grid-template-columns: repeat(auto-fill, minmax(156px, 1fr));
    gap: 10px;
  }
  .us-oauth-grid {
    grid-template-columns: 1fr;
  }
  .us-fm-actions {
    grid-template-columns: repeat(2, 1fr);
  }
}
.us-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2200;
  background: rgba(10, 12, 18, 0.62);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.us-modal-panel {
  width: min(460px, 100%);
  border-radius: 16px;
  border: 1px solid var(--glass-border, #d8dce3);
  background: var(--el-bg-color, rgba(255, 255, 255, 0.94));
  color: var(--el-text-color-primary, #1d2129);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.28);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
html.dark .us-modal-panel {
  border-color: rgba(255, 255, 255, 0.12);
  background: rgba(20, 21, 26, 0.96);
  color: #f4f4f5;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
}
.us-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e6eb);
}
html.dark .us-modal-header {
  border-bottom-color: rgba(255, 255, 255, 0.08);
}
.us-modal-head-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.us-modal-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: color-mix(in srgb, var(--primary-color, #2563eb) 14%, transparent);
  color: var(--primary-color, #2563eb);
}
html.dark .us-modal-icon {
  background: color-mix(in srgb, var(--primary-color, #4a5d9b) 24%, transparent);
  color: #93a8f8;
}
.us-modal-icon.is-danger {
  background: rgba(220, 38, 38, 0.12);
  color: #dc2626;
}
html.dark .us-modal-icon.is-danger {
  background: rgba(248, 113, 113, 0.16);
  color: #f87171;
}
.us-modal-icon svg {
  width: 16px;
  height: 16px;
}
.us-modal-title {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
}
.us-modal-subtitle {
  font-size: 12px;
  color: var(--el-text-color-secondary, #59636e);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
html.dark .us-modal-subtitle {
  color: var(--el-text-color-secondary, #a1a1aa);
}
.us-modal-close {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 0;
  background: transparent;
  color: var(--el-text-color-secondary, #59636e);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  line-height: 1;
}
.us-modal-close:hover {
  background: rgba(128, 128, 128, 0.14);
  color: var(--el-text-color-primary, #1d2129);
}
html.dark .us-modal-close:hover {
  color: #fafafa;
}
.us-modal-body {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.us-modal-preview {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-radius: 12px;
  border: 1px solid var(--el-border-color-lighter, #e5e6eb);
  background: var(--el-fill-color-lighter, #f7f8fa);
}
html.dark .us-modal-preview {
  border-color: rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.03);
}
.us-modal-thumb {
  width: 46px;
  height: 38px;
  border-radius: 8px;
  object-fit: cover;
  flex-shrink: 0;
  background: rgba(128, 128, 128, 0.14);
}
.us-modal-thumb-fallback {
  width: 46px;
  height: 38px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
  background: color-mix(in srgb, var(--primary-color, #2563eb) 14%, transparent);
  color: var(--primary-color, #2563eb);
}
html.dark .us-modal-thumb-fallback {
  color: #a5b4fc;
}
.us-modal-mode-toggle {
  display: inline-flex;
  border-radius: 8px;
  border: 1px solid var(--glass-border, #d8dce3);
  overflow: hidden;
}
html.dark .us-modal-mode-toggle {
  border-color: rgba(255, 255, 255, 0.12);
}
.us-modal-mode-toggle button {
  padding: 4px 9px;
  border: 0;
  font-size: 11px;
  background: transparent;
  color: var(--el-text-color-secondary, #59636e);
  cursor: pointer;
}
html.dark .us-modal-mode-toggle button {
  color: var(--el-text-color-secondary, #a1a1aa);
}
.us-modal-mode-toggle button.is-active {
  background: var(--primary-color, #2563eb);
  color: #fff;
  font-weight: 500;
}
html.dark .us-modal-mode-toggle button.is-active {
  background: var(--primary-color, #4a5d9b);
}
.us-modal-input-group {
  display: flex;
  align-items: stretch;
  border-radius: 10px;
  border: 1px solid var(--glass-border, #d8dce3);
  background: var(--el-fill-color-lighter, #ffffff);
  overflow: hidden;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
html.dark .us-modal-input-group {
  border-color: rgba(255, 255, 255, 0.14);
  background: rgba(0, 0, 0, 0.25);
}
.us-modal-input-group:focus-within {
  border-color: var(--primary-color, #2563eb);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary-color, #2563eb) 22%, transparent);
}
html.dark .us-modal-input-group:focus-within {
  border-color: var(--primary-color-accent, #6f82c2);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary-color-accent, #6f82c2) 25%, transparent);
}
.us-modal-affix {
  display: inline-flex;
  align-items: center;
  padding: 0 10px;
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--el-text-color-secondary, #59636e);
  background: rgba(128, 128, 128, 0.1);
  border-right: 1px solid var(--el-border-color-lighter, #e5e6eb);
  max-width: 44%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: none;
}
.us-modal-affix.is-suffix {
  border-right: 0;
  border-left: 1px solid var(--el-border-color-lighter, #e5e6eb);
  flex-shrink: 0;
}
html.dark .us-modal-affix {
  color: #a1a1aa;
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(255, 255, 255, 0.08);
}
.us-modal-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--el-text-color-primary, #1d2129);
  padding: 9px 11px;
  font-size: 13px;
}
html.dark .us-modal-input {
  color: #fafafa;
}
.us-modal-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.us-modal-path-preview {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--el-text-color-secondary, #59636e);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
html.dark .us-modal-path-preview {
  color: #a1a1aa;
}
.us-modal-status {
  flex-shrink: 0;
  font-weight: 500;
  color: var(--el-text-color-secondary, #59636e);
}
.us-modal-status.is-ok {
  color: #16a34a;
}
html.dark .us-modal-status.is-ok {
  color: #4ade80;
}
.us-modal-status.is-err {
  color: #dc2626;
}
html.dark .us-modal-status.is-err {
  color: #f87171;
}
.us-modal-dir-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.us-modal-chip {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  border: 1px solid var(--el-border-color-lighter, #e5e6eb);
  background: rgba(128, 128, 128, 0.08);
  color: var(--el-text-color-regular, #4e5969);
  cursor: pointer;
}
html.dark .us-modal-chip {
  border-color: rgba(255, 255, 255, 0.12);
  color: #d4d4d8;
}
.us-modal-chip:hover {
  border-color: var(--primary-color, #2563eb);
  color: var(--primary-color, #2563eb);
}
.us-modal-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 18px;
  border-top: 1px solid var(--el-border-color-lighter, #e5e6eb);
  background: rgba(128, 128, 128, 0.04);
}
html.dark .us-modal-footer {
  border-top-color: rgba(255, 255, 255, 0.08);
  background: rgba(0, 0, 0, 0.18);
}
.us-modal-btn-disabled {
  opacity: 0.45;
  cursor: not-allowed;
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
 * @param {HTMLElement | null} [badge=null]
 */
function startQuotaCountdown(badge = null) {
    stopQuotaTimer();
    const render = () => {
        const now = Date.now();
        const activeBadge = badge || document.getElementById('us-quota-badge');
        if (activeBadge) {
            activeBadge.textContent = formatCooldownLabel(cachedQuota, now);
        }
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
            if (activeBadge) {
                activeBadge.textContent = formatCooldownLabel(cachedQuota, refreshedNow);
            }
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

/** @type {Promise<any> | null} */
let pendingQuotaRefresh = null;

async function refreshQuota() {
    if (pendingQuotaRefresh) return pendingQuotaRefresh;
    pendingQuotaRefresh = (async () => {
        try {
            const res = await fetch('/api/uploadQuota', { credentials: 'same-origin' });
            if (!res.ok) return null;
            cachedQuota = await res.json();
            startQuotaCountdown(document.getElementById('us-quota-badge'));
            return cachedQuota;
        } catch {
            return null;
        } finally {
            pendingQuotaRefresh = null;
        }
    })();
    return pendingQuotaRefresh;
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

let lastCooldownToastAt = 0;

/**
 * 统一处理 fetch 与 XMLHttpRequest（axios）上传响应，刷新冷却倒计时并提示 403/429
 * @param {number} status
 * @param {string} responseText
 * @param {string} urlStr
 */
function handleUploadHttpResult(status, responseText, urlStr) {
    if (!urlStr || !urlStr.includes('/upload') || urlStr.includes('/api/uploadQuota')) {
        return;
    }
    if (status === 403) {
        try {
            const data = JSON.parse(responseText || '{}');
            if (data?.code === 'EXCLUSIVE_FOLDER_FORBIDDEN') {
                showToast('无法上传到其他用户的专属文件夹', 'error');
            }
        } catch {
            // ignore parse error
        }
        return;
    }
    if (status === 429) {
        try {
            const data = JSON.parse(responseText || '{}');
            if (data?.code === 'UPLOAD_COOLDOWN') {
                cachedQuota = data;
                startQuotaCountdown(document.getElementById('us-quota-badge'));
                const now = Date.now();
                if (now - lastCooldownToastAt > 1500) {
                    lastCooldownToastAt = now;
                    showToast(data.error || `上传冷却中，请 ${data.retryAfterSec || 1} 秒后再试`, 'error');
                }
            }
        } catch {
            // ignore parse error
        }
        return;
    }
    if (status >= 200 && status < 300) {
        refreshQuota();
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
        if (urlStr.includes('/upload') && !urlStr.includes('/api/uploadQuota')) {
            if (response.status === 403 || response.status === 429) {
                try {
                    const text = await response.clone().text();
                    handleUploadHttpResult(response.status, text, urlStr);
                } catch {
                    // ignore clone/read error
                }
            } else if (response.ok) {
                handleUploadHttpResult(response.status, '', urlStr);
            }
        }
        return response;
    };

    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
        const origOpen = XMLHttpRequest.prototype.open;
        const origSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (method, url) {
            /** @type {any} */ (this)._usUrl = typeof url === 'string' ? url : String(url || '');
            return origOpen.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function () {
            const urlStr = String(/** @type {any} */ (this)._usUrl || '');
            if (urlStr.includes('/upload') && !urlStr.includes('/api/uploadQuota')) {
                this.addEventListener('load', () => {
                    let bodyText = '';
                    try {
                        if (!this.responseType || this.responseType === 'text') {
                            bodyText = this.responseText || '';
                        } else if (this.responseType === 'json' && this.response) {
                            bodyText = JSON.stringify(this.response);
                        }
                    } catch {
                        bodyText = '';
                    }
                    handleUploadHttpResult(this.status, bodyText, urlStr);
                });
            }
            return origSend.apply(this, arguments);
        };
    }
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
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="14" width="7" height="7" rx="1"></rect><rect x="3" y="14" width="7" height="7" rx="1"></rect></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg>',
    discord: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>',
    google: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"/></svg>',
    github: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>',
};

const OAUTH_META = [
    { id: 'discord', name: 'Discord' },
    { id: 'google', name: 'Google' },
    { id: 'github', name: 'GitHub' },
];

async function fetchOAuthProviders() {
    try {
        const res = await fetch('/api/auth/oauth/providers', { credentials: 'same-origin' });
        if (!res.ok) return OAUTH_META.map(p => ({ ...p, enabled: false }));
        const data = await res.json();
        return Array.isArray(data?.providers) && data.providers.length
            ? data.providers
            : OAUTH_META.map(p => ({ ...p, enabled: false }));
    } catch {
        return OAUTH_META.map(p => ({ ...p, enabled: false }));
    }
}

/**
 * 渲染登录/注册页下方的第三方登录按钮区
 * @param {HTMLElement} host
 * @param {() => string} [getInviteCode]
 */
async function renderOAuthLoginSection(host, getInviteCode) {
    const providers = await fetchOAuthProviders();
    host.replaceChildren();
    const divider = document.createElement('div');
    divider.className = 'us-oauth-divider';
    divider.textContent = '或使用第三方账号登录';
    host.appendChild(divider);

    const grid = document.createElement('div');
    grid.className = 'us-oauth-grid';
    let anyEnabled = false;
    for (const p of providers) {
        if (p.enabled) anyEnabled = true;
        const btn = document.createElement(p.enabled ? 'a' : 'button');
        btn.className = 'us-oauth-btn';
        if (p.enabled) {
            const a = /** @type {HTMLAnchorElement} */ (btn);
            a.href = `/api/auth/oauth/${encodeURIComponent(p.id)}`;
            a.addEventListener('click', (e) => {
                const invite = getInviteCode ? getInviteCode().trim() : '';
                if (invite) {
                    e.preventDefault();
                    location.href = `/api/auth/oauth/${encodeURIComponent(p.id)}?invite=${encodeURIComponent(invite)}`;
                }
            });
        } else {
            const b = /** @type {HTMLButtonElement} */ (btn);
            b.type = 'button';
            b.setAttribute('aria-disabled', 'true');
            b.addEventListener('click', () => {
                showToast(`${p.name} 登录待管理员配置 Client ID / Secret 后启用`, 'error');
            });
        }
        const iconWrap = document.createElement('span');
        iconWrap.innerHTML = US_ICONS[p.id] || '';
        const nameSpan = document.createElement('span');
        nameSpan.textContent = p.name;
        btn.append(iconWrap, nameSpan);
        if (!p.enabled) {
            const sub = document.createElement('span');
            sub.className = 'us-oauth-sub';
            sub.textContent = '待配置';
            btn.appendChild(sub);
        }
        grid.appendChild(btn);
    }
    host.appendChild(grid);

    if (!anyEnabled) {
        const note = document.createElement('p');
        note.className = 'us-hint';
        note.style.marginTop = '8px';
        note.style.textAlign = 'center';
        note.textContent = '管理员在环境变量中配置对应密钥后即可启用一键登录。';
        host.appendChild(note);
    }
}

/**
 * 格式化时间戳为简短可读时间
 * @param {any} raw
 * @returns {string}
 */
function formatShortTime(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return '-';
    const d = new Date(n);
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 格式化文件体积
 * @param {any} meta
 * @returns {string}
 */
function formatFileSize(meta) {
    const bytes = Number(meta?.FileSizeBytes);
    if (Number.isFinite(bytes) && bytes > 0) {
        if (bytes < 1024) return `${Math.round(bytes)} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }
    const mb = Number(meta?.FileSize);
    if (!Number.isFinite(mb) || mb <= 0) return '-';
    if (mb < 1) return `${Math.max(1, Math.round(mb * 1024))} KB`;
    return `${mb.toFixed(2)} MB`;
}

const US_DIALOG_ICONS = {
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>',
    folderMove: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"></path><polyline points="12 11 15 14 12 17"></polyline><line x1="9" y1="14" x2="15" y2="14"></line></svg>',
    danger: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
    key: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="15.5" r="5.5"></circle><path d="M21 2l-9.6 9.6"></path><path d="M15.5 7.5l3 3L22 7l-3-3"></path></svg>',
};

/**
 * 创建统一风格的毛玻璃弹窗框架
 * @param {{ title: string, subtitle?: string, icon?: string, danger?: boolean, onClose: () => void }} opts
 */
function createThemeModalShell(opts) {
    ensureStyle();
    const backdrop = document.createElement('div');
    backdrop.className = 'us-modal-backdrop';

    const panel = document.createElement('div');
    panel.className = 'us-modal-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');

    const header = document.createElement('div');
    header.className = 'us-modal-header';

    const headLeft = document.createElement('div');
    headLeft.className = 'us-modal-head-left';

    const iconWrap = document.createElement('div');
    iconWrap.className = `us-modal-icon${opts.danger ? ' is-danger' : ''}`;
    iconWrap.innerHTML = opts.icon || US_DIALOG_ICONS.edit;

    const headText = document.createElement('div');
    headText.style.minWidth = '0';
    const titleEl = document.createElement('div');
    titleEl.className = 'us-modal-title';
    titleEl.textContent = opts.title;
    headText.appendChild(titleEl);
    if (opts.subtitle) {
        const subEl = document.createElement('div');
        subEl.className = 'us-modal-subtitle';
        subEl.textContent = opts.subtitle;
        headText.appendChild(subEl);
    }
    headLeft.append(iconWrap, headText);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'us-modal-close';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.textContent = '×';
    header.append(headLeft, closeBtn);

    const body = document.createElement('div');
    body.className = 'us-modal-body';

    const footer = document.createElement('div');
    footer.className = 'us-modal-footer';

    const footerHint = document.createElement('span');
    footerHint.className = 'us-hint';
    footerHint.textContent = 'Enter 确认 · Esc 取消';

    const footerBtns = document.createElement('div');
    footerBtns.className = 'us-row';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'us-btn';
    cancelBtn.textContent = '取消';

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = opts.danger ? 'us-btn us-btn-danger' : 'us-btn us-btn-primary';
    confirmBtn.textContent = '确认';

    footerBtns.append(cancelBtn, confirmBtn);
    footer.append(footerHint, footerBtns);

    panel.append(header, body, footer);
    backdrop.appendChild(panel);

    let closed = false;
    const onKey = (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            cleanup();
            opts.onClose();
        }
    };
    const cleanup = () => {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onKey);
        backdrop.remove();
    };
    closeBtn.addEventListener('click', () => {
        cleanup();
        opts.onClose();
    });
    cancelBtn.addEventListener('click', () => {
        cleanup();
        opts.onClose();
    });
    backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
            cleanup();
            opts.onClose();
        }
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(backdrop);

    return { backdrop, panel, header, body, footer, footerHint, cancelBtn, confirmBtn, cleanup };
}

/**
 * 主题化重命名弹窗（锁定目录前缀，默认锁定扩展名，可切换含扩展名编辑）
 * @param {{ fileId: string, fileName?: string, fileType?: string, sizeLabel?: string, thumbUrl?: string }} opts
 * @returns {Promise<string | null>}
 */
function openRenameDialog(opts) {
    const parts = splitRenameTarget(opts.fileId);
    const hasExt = Boolean(parts.ext);
    let mode = hasExt ? 'stem' : 'full';

    return new Promise((resolve) => {
        let resolved = false;
        const finish = (val) => {
            if (resolved) return;
            resolved = true;
            shell.cleanup();
            resolve(val);
        };

        const shell = createThemeModalShell({
            title: '重命名文件',
            subtitle: `原文件：${opts.fileName || parts.fileName}${opts.sizeLabel ? ` · ${opts.sizeLabel}` : ''}`,
            icon: US_DIALOG_ICONS.edit,
            onClose: () => finish(null),
        });
        shell.confirmBtn.textContent = '确认重命名';

        // 缩略图与当前路径预览卡片
        const previewCard = document.createElement('div');
        previewCard.className = 'us-modal-preview';
        if (opts.thumbUrl) {
            const img = document.createElement('img');
            img.className = 'us-modal-thumb';
            img.src = opts.thumbUrl;
            img.alt = opts.fileName || parts.fileName;
            previewCard.appendChild(img);
        } else {
            const fb = document.createElement('div');
            fb.className = 'us-modal-thumb-fallback';
            fb.textContent = (parts.ext.replace(/^\./, '') || String(opts.fileType || '').split('/')[1] || 'FILE').slice(0, 4).toUpperCase();
            previewCard.appendChild(fb);
        }
        const previewText = document.createElement('div');
        previewText.style.minWidth = '0';
        previewText.style.flex = '1';
        const previewMain = document.createElement('div');
        previewMain.style.fontSize = '12px';
        previewMain.style.fontWeight = '600';
        previewMain.style.overflow = 'hidden';
        previewMain.style.textOverflow = 'ellipsis';
        previewMain.style.whiteSpace = 'nowrap';
        previewMain.textContent = opts.fileId;
        const previewSub = document.createElement('div');
        previewSub.className = 'us-hint';
        previewSub.textContent = '所在目录已锁定在你的专属空间内';
        previewText.append(previewMain, previewSub);
        previewCard.appendChild(previewText);
        shell.body.appendChild(previewCard);

        // 标签与「仅改文件名 / 含扩展名」切换
        const labelRow = document.createElement('div');
        labelRow.className = 'us-modal-meta-row';
        const label = document.createElement('label');
        label.style.fontWeight = '500';
        label.textContent = '新文件名';
        labelRow.appendChild(label);

        let stemBtn = null;
        let fullBtn = null;
        if (hasExt) {
            const toggle = document.createElement('div');
            toggle.className = 'us-modal-mode-toggle';
            stemBtn = document.createElement('button');
            stemBtn.type = 'button';
            stemBtn.textContent = '仅改文件名';
            stemBtn.className = 'is-active';
            fullBtn = document.createElement('button');
            fullBtn.type = 'button';
            fullBtn.textContent = '含扩展名';
            toggle.append(stemBtn, fullBtn);
            labelRow.appendChild(toggle);
        }
        shell.body.appendChild(labelRow);

        const group = document.createElement('div');
        group.className = 'us-modal-input-group';
        if (parts.dirPrefix) {
            const prefix = document.createElement('span');
            prefix.className = 'us-modal-affix';
            prefix.title = parts.dirPrefix;
            prefix.textContent = parts.dirPrefix;
            group.appendChild(prefix);
        }
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'us-modal-input';
        input.value = mode === 'stem' ? parts.stem : parts.fileName;
        input.placeholder = '输入新的文件名';
        input.autocomplete = 'off';
        input.spellcheck = false;
        group.appendChild(input);

        const extBadge = document.createElement('span');
        extBadge.className = 'us-modal-affix is-suffix';
        extBadge.textContent = parts.ext;
        extBadge.style.display = mode === 'stem' ? '' : 'none';
        group.appendChild(extBadge);
        shell.body.appendChild(group);

        const metaRow = document.createElement('div');
        metaRow.className = 'us-modal-meta-row';
        const pathPreview = document.createElement('span');
        pathPreview.className = 'us-modal-path-preview';
        const statusEl = document.createElement('span');
        statusEl.className = 'us-modal-status';
        metaRow.append(pathPreview, statusEl);
        shell.body.appendChild(metaRow);

        const computeNext = () => {
            const raw = input.value.trim();
            if (!raw) return '';
            return mode === 'stem' ? `${raw}${parts.ext}` : raw;
        };

        const syncState = () => {
            const raw = input.value.trim();
            const nextFile = computeNext();
            const fullNext = nextFile ? `${parts.dirPrefix}${nextFile}` : '';
            pathPreview.textContent = fullNext ? `预览：${fullNext}` : `预览：${parts.dirPrefix}...`;

            const err = validateRenameFilename(raw);
            if (err) {
                statusEl.textContent = err;
                statusEl.className = 'us-modal-status is-err';
                shell.confirmBtn.disabled = true;
                shell.confirmBtn.classList.add('us-modal-btn-disabled');
                return null;
            }
            if (nextFile === parts.fileName) {
                statusEl.textContent = '未修改';
                statusEl.className = 'us-modal-status';
                shell.confirmBtn.disabled = true;
                shell.confirmBtn.classList.add('us-modal-btn-disabled');
                return null;
            }
            statusEl.textContent = '可保存';
            statusEl.className = 'us-modal-status is-ok';
            shell.confirmBtn.disabled = false;
            shell.confirmBtn.classList.remove('us-modal-btn-disabled');
            return fullNext;
        };

        if (stemBtn && fullBtn) {
            stemBtn.addEventListener('click', () => {
                if (mode === 'stem') return;
                mode = 'stem';
                stemBtn.classList.add('is-active');
                fullBtn.classList.remove('is-active');
                extBadge.style.display = '';
                const cur = input.value.trim();
                if (cur.toLowerCase().endsWith(parts.ext.toLowerCase())) {
                    input.value = cur.slice(0, -parts.ext.length);
                }
                syncState();
                input.focus();
            });
            fullBtn.addEventListener('click', () => {
                if (mode === 'full') return;
                mode = 'full';
                fullBtn.classList.add('is-active');
                stemBtn.classList.remove('is-active');
                extBadge.style.display = 'none';
                const cur = input.value.trim();
                if (cur && !cur.includes('.')) {
                    input.value = `${cur}${parts.ext}`;
                }
                syncState();
                input.focus();
            });
        }

        const submit = () => {
            const nextFull = syncState();
            if (nextFull) finish(nextFull);
        };
        input.addEventListener('input', syncState);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            }
        });
        shell.confirmBtn.addEventListener('click', submit);

        syncState();
        window.setTimeout(() => {
            input.focus();
            input.select();
        }, 0);
    });
}

/**
 * 主题化移动文件/批量移动弹窗（锁定 homeDir 前缀，提供目录快捷标签）
 * @param {{ title: string, subtitle?: string, homeDir: string, currentDir: string, suggestions?: string[] }} opts
 * @returns {Promise<string | null>}
 */
function openMoveDialog(opts) {
    const cleanHome = String(opts.homeDir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const cleanCur = String(opts.currentDir || cleanHome).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const initialSub = cleanCur.startsWith(`${cleanHome}/`) ? cleanCur.slice(cleanHome.length + 1) : '';

    return new Promise((resolve) => {
        let resolved = false;
        const finish = (val) => {
            if (resolved) return;
            resolved = true;
            shell.cleanup();
            resolve(val);
        };

        const shell = createThemeModalShell({
            title: opts.title,
            subtitle: opts.subtitle || `目标目录必须留在 ${cleanHome} 内`,
            icon: US_DIALOG_ICONS.folderMove,
            onClose: () => finish(null),
        });
        shell.confirmBtn.textContent = '确认移动';

        const label = document.createElement('label');
        label.style.fontSize = '12px';
        label.style.fontWeight = '500';
        label.textContent = '目标子目录（留空表示根目录）';
        shell.body.appendChild(label);

        const group = document.createElement('div');
        group.className = 'us-modal-input-group';
        const prefix = document.createElement('span');
        prefix.className = 'us-modal-affix';
        prefix.textContent = `${cleanHome}/`;
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'us-modal-input';
        input.value = initialSub;
        input.placeholder = '例如：photos/2026（可新建目录）';
        input.autocomplete = 'off';
        input.spellcheck = false;
        group.append(prefix, input);
        shell.body.appendChild(group);

        const chipSet = new Set(['']);
        for (const s of (opts.suggestions || [])) {
            const cleaned = String(s || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
            if (cleaned.startsWith(`${cleanHome}/`)) chipSet.add(cleaned.slice(cleanHome.length + 1));
            else if (cleaned && cleaned !== cleanHome) chipSet.add(cleaned);
        }
        const chipsWrap = document.createElement('div');
        chipsWrap.className = 'us-modal-dir-chips';
        for (const sub of chipSet) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'us-modal-chip';
            chip.textContent = sub ? `📁 ${sub}` : '📁 根目录';
            chip.addEventListener('click', () => {
                input.value = sub;
                syncState();
                input.focus();
            });
            chipsWrap.appendChild(chip);
        }
        shell.body.appendChild(chipsWrap);

        const metaRow = document.createElement('div');
        metaRow.className = 'us-modal-meta-row';
        const pathPreview = document.createElement('span');
        pathPreview.className = 'us-modal-path-preview';
        const statusEl = document.createElement('span');
        statusEl.className = 'us-modal-status';
        metaRow.append(pathPreview, statusEl);
        shell.body.appendChild(metaRow);

        const syncState = () => {
            const raw = input.value.trim();
            if (raw.includes('..') || raw.includes('\\') || raw.includes('\0')) {
                statusEl.textContent = '非法路径';
                statusEl.className = 'us-modal-status is-err';
                pathPreview.textContent = `预览：${cleanHome}/...`;
                shell.confirmBtn.disabled = true;
                shell.confirmBtn.classList.add('us-modal-btn-disabled');
                return null;
            }
            const dist = resolveUserTargetFolder(cleanHome, raw);
            pathPreview.textContent = `预览：${dist}`;
            statusEl.textContent = '可移动';
            statusEl.className = 'us-modal-status is-ok';
            shell.confirmBtn.disabled = false;
            shell.confirmBtn.classList.remove('us-modal-btn-disabled');
            return dist;
        };

        const submit = () => {
            const dist = syncState();
            if (dist) finish(dist);
        };
        input.addEventListener('input', syncState);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            }
        });
        shell.confirmBtn.addEventListener('click', submit);

        syncState();
        window.setTimeout(() => {
            input.focus();
            input.select();
        }, 0);
    });
}

/**
 * 主题化确认弹窗（删除 / 解绑等危险或重要操作）
 * @param {{ title: string, message: string, detail?: string, confirmText?: string, danger?: boolean }} opts
 * @returns {Promise<boolean>}
 */
function openConfirmDialog(opts) {
    return new Promise((resolve) => {
        let resolved = false;
        const finish = (ok) => {
            if (resolved) return;
            resolved = true;
            shell.cleanup();
            resolve(ok);
        };
        const shell = createThemeModalShell({
            title: opts.title,
            icon: opts.danger ? US_DIALOG_ICONS.danger : US_DIALOG_ICONS.edit,
            danger: Boolean(opts.danger),
            onClose: () => finish(false),
        });
        shell.confirmBtn.textContent = opts.confirmText || '确认';

        const msg = document.createElement('div');
        msg.style.fontSize = '13px';
        msg.style.lineHeight = '1.6';
        msg.textContent = opts.message;
        shell.body.appendChild(msg);

        if (opts.detail) {
            const detail = document.createElement('div');
            detail.className = 'us-modal-preview';
            detail.style.fontSize = '12px';
            detail.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
            detail.style.wordBreak = 'break-all';
            detail.textContent = opts.detail;
            shell.body.appendChild(detail);
        }

        const onEnter = (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                document.removeEventListener('keydown', onEnter);
                finish(true);
            }
        };
        document.addEventListener('keydown', onEnter);
        shell.confirmBtn.addEventListener('click', () => {
            document.removeEventListener('keydown', onEnter);
            finish(true);
        });
        const origCleanup = shell.cleanup;
        shell.cleanup = () => {
            document.removeEventListener('keydown', onEnter);
            origCleanup();
        };
        window.setTimeout(() => shell.confirmBtn.focus(), 0);
    });
}

/**
 * 主题化通用输入弹窗（管理员调拉新 / 改密）
 * @param {{ title: string, subtitle?: string, label: string, type?: string, value?: string, placeholder?: string, confirmText?: string, validate?: (val: string) => string | null, hint?: (val: string) => string }} opts
 * @returns {Promise<string | null>}
 */
function openInputDialog(opts) {
    return new Promise((resolve) => {
        let resolved = false;
        const finish = (val) => {
            if (resolved) return;
            resolved = true;
            shell.cleanup();
            resolve(val);
        };
        const shell = createThemeModalShell({
            title: opts.title,
            subtitle: opts.subtitle,
            icon: US_DIALOG_ICONS.key,
            onClose: () => finish(null),
        });
        shell.confirmBtn.textContent = opts.confirmText || '保存';

        const label = document.createElement('label');
        label.style.fontSize = '12px';
        label.style.fontWeight = '500';
        label.textContent = opts.label;
        shell.body.appendChild(label);

        const group = document.createElement('div');
        group.className = 'us-modal-input-group';
        const input = document.createElement('input');
        input.type = opts.type || 'text';
        input.className = 'us-modal-input';
        input.value = opts.value ?? '';
        input.placeholder = opts.placeholder || '';
        input.autocomplete = opts.type === 'password' ? 'new-password' : 'off';
        group.appendChild(input);
        shell.body.appendChild(group);

        const metaRow = document.createElement('div');
        metaRow.className = 'us-modal-meta-row';
        const hintEl = document.createElement('span');
        hintEl.className = 'us-hint';
        const statusEl = document.createElement('span');
        statusEl.className = 'us-modal-status';
        metaRow.append(hintEl, statusEl);
        shell.body.appendChild(metaRow);

        const syncState = () => {
            const val = input.value;
            if (opts.hint) hintEl.textContent = opts.hint(val);
            const err = opts.validate ? opts.validate(val) : null;
            if (err) {
                statusEl.textContent = err;
                statusEl.className = 'us-modal-status is-err';
                shell.confirmBtn.disabled = true;
                shell.confirmBtn.classList.add('us-modal-btn-disabled');
                return false;
            }
            statusEl.textContent = '可保存';
            statusEl.className = 'us-modal-status is-ok';
            shell.confirmBtn.disabled = false;
            shell.confirmBtn.classList.remove('us-modal-btn-disabled');
            return true;
        };

        const submit = () => {
            if (syncState()) finish(input.value);
        };
        input.addEventListener('input', syncState);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            }
        });
        shell.confirmBtn.addEventListener('click', submit);

        syncState();
        window.setTimeout(() => {
            input.focus();
            if (input.type !== 'password') input.select();
        }, 0);
    });
}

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
    const params = new URLSearchParams(location.search);
    const oauthErr = params.get('oauth_error') || '';
    if (oauthErr) {
        stripOAuthQueryParams(['oauth_error']);
    }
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
        <div id="us-login-oauth"></div>
      </div>
    `;

    const oauthHost = /** @type {HTMLElement} */ (root.querySelector('#us-login-oauth'));
    renderOAuthLoginSection(oauthHost);

    const form = /** @type {HTMLFormElement} */ (root.querySelector('#us-login-form'));
    const errEl = /** @type {HTMLElement} */ (root.querySelector('#us-login-error'));
    if (oauthErr) errEl.textContent = oauthErr;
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
        <div id="us-reg-oauth"></div>
      </div>
    `;

    const regParams = new URLSearchParams(location.search);
    const oauthRegErr = regParams.get('oauth_error') || '';
    if (oauthRegErr) {
        stripOAuthQueryParams(['oauth_error']);
    }

    const inviteInput = /** @type {HTMLInputElement} */ (root.querySelector('#us-reg-invite'));
    if (urlInvite) inviteInput.value = urlInvite.trim().toUpperCase();

    const oauthHost = /** @type {HTMLElement} */ (root.querySelector('#us-reg-oauth'));
    renderOAuthLoginSection(oauthHost, () => inviteInput.value);

    const form = /** @type {HTMLFormElement} */ (root.querySelector('#us-register-form'));
    const errEl = /** @type {HTMLElement} */ (root.querySelector('#us-reg-error'));
    if (oauthRegErr) errEl.textContent = oauthRegErr;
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
        } catch {
            errEl.textContent = '网络请求失败，请稍后重试';
        }
    });
}

async function mountMyFilesPage() {
    const root = createPageRoot();
    root.innerHTML = '<div class="us-shell"><p class="us-hint">正在加载用户信息...</p></div>';

    const urlParams = new URLSearchParams(location.search);
    let oauthOk = urlParams.get('oauth_ok') || '';
    let oauthErr = urlParams.get('oauth_error') || '';
    const oauthBindComplete = urlParams.get('oauth_bind_complete') === '1';
    if (oauthOk || oauthErr || oauthBindComplete) {
        stripOAuthQueryParams(['oauth_ok', 'oauth_error', 'oauth_bind_complete']);
    }

    const meRes = await fetch('/api/user/me', { credentials: 'same-origin' });
    if (meRes.status === 401) {
        history.replaceState({}, '', '/user-login');
        return;
    }
    const meData = await meRes.json();
    let user = meData.user;
    let currentQuota = meData.uploadQuota || null;
    cachedQuota = currentQuota;
    cachedSession = { valid: true, authType: 'user', user };

    if (oauthBindComplete) {
        try {
            const bindRes = await fetch('/api/user/oauth/bind-complete', {
                method: 'POST',
                credentials: 'same-origin',
            });
            const bindData = await bindRes.json().catch(() => ({}));
            if (bindRes.ok && bindData?.user) {
                user = bindData.user;
                cachedSession = { valid: true, authType: 'user', user };
                oauthOk = bindData.message || '已成功绑定第三方账号';
            } else {
                oauthErr = bindData?.error || '绑定失败，请重试';
            }
        } catch {
            oauthErr = '绑定请求失败，请稍后重试';
        }
    }

    if (oauthOk) {
        setSyncedFolderUser('');
        syncStoredUploadFolder(user.homeDir, user.username, true);
    }
    let currentDir = user.homeDir;
    let searchKeyword = '';
    let fileTypeFilter = '';
    /** @type {'newest' | 'oldest' | 'name_asc' | 'name_desc' | 'size_desc' | 'size_asc'} */
    let sortBy = 'newest';
    /** @type {'url' | 'md' | 'html' | 'bbcode'} */
    let linkMode = 'url';
    /** @type {'grid' | 'list'} */
    let viewMode = 'grid';
    try {
        if (localStorage.getItem('us_myfiles_view') === 'list') viewMode = 'list';
    } catch {
        viewMode = 'grid';
    }
    const pageSize = 40;
    let pageIndex = 0;
    let totalCount = 0;
    /** @type {any[]} */
    let currentFiles = [];
    /** @type {string[]} */
    let currentSubDirs = [];
    /** @type {Set<string>} */
    const selectedIds = new Set();

    root.innerHTML = `
      <div class="us-shell us-fm-shell">
        <div class="us-header">
          <div class="us-header-left">
            <h1 class="us-title">我的文件</h1>
            <span class="us-badge" id="us-home-badge"></span>
            <span class="us-badge" id="us-my-quota-badge"></span>
          </div>
          <div class="us-row">
            <a class="us-btn" href="/">主页上传</a>
            <button type="button" class="us-btn" id="us-toggle-settings-btn">账号设置</button>
            <button type="button" class="us-btn" id="us-logout-btn">退出登录</button>
          </div>
        </div>

        <div class="us-card" id="us-settings-card" style="display:none;">
          <div style="display:flex;flex-direction:column;gap:16px;">
            <div>
              <strong style="display:block;margin-bottom:6px;" id="us-pwd-heading">修改密码</strong>
              <p class="us-hint" style="margin:0 0 10px;" id="us-pwd-hint">新密码需 8-128 位，至少包含一个字母和一个数字，不能包含用户名，且不能与最近使用过的 6 个密码相同。</p>
              <form id="us-change-pwd-form" class="us-row">
                <input id="us-cur-pwd" class="us-input" type="password" placeholder="当前密码" autocomplete="current-password" />
                <input id="us-new-pwd" class="us-input" type="password" placeholder="新密码（8-128位）" required minlength="8" maxlength="128" autocomplete="new-password" />
                <input id="us-confirm-pwd" class="us-input" type="password" placeholder="确认新密码" required minlength="8" maxlength="128" autocomplete="new-password" />
                <button type="submit" class="us-btn us-btn-primary">保存密码</button>
              </form>
            </div>
            <div style="border-top:1px solid rgba(128,128,128,0.18);padding-top:14px;">
              <strong style="display:block;margin-bottom:6px;">第三方登录绑定</strong>
              <p class="us-hint" style="margin:0 0 10px;">绑定后可用 Discord / Google / GitHub 直接登录当前账号。</p>
              <div id="us-oauth-bindings" style="display:flex;flex-direction:column;gap:8px;"></div>
            </div>
          </div>
        </div>

        <div class="us-card us-vip-bar" id="us-vip-card">
          <div>
            <strong id="us-vip-summary"></strong>
            <span class="us-hint" id="us-vip-detail" style="margin-left:10px;"></span>
          </div>
          <div class="us-row">
            <span class="us-hint">我的邀请码</span>
            <code id="us-invite-code" style="padding:3px 8px;border-radius:6px;background:rgba(128,128,128,0.14);font-size:12px;"></code>
            <button type="button" class="us-btn" id="us-copy-code-btn">复制码</button>
            <button type="button" class="us-btn us-btn-primary" id="us-copy-link-btn">复制邀请链接</button>
          </div>
        </div>

        <div class="us-card us-fm-dropzone" id="us-fm-dropzone">
          <div class="us-fm-toolbar" style="margin-bottom:10px;">
            <nav class="us-breadcrumb" id="us-breadcrumbs" aria-label="目录路径"></nav>
            <div class="us-fm-toolbar-group">
              <input id="us-subfolder-input" class="us-input" placeholder="上传子目录（可选）" style="width:146px;" />
              <label class="us-btn us-btn-primary" style="cursor:pointer;">
                上传到此目录
                <input id="us-upload-input" type="file" multiple style="display:none;" />
              </label>
            </div>
          </div>

          <div class="us-fm-toolbar" style="margin-bottom:12px;">
            <div class="us-fm-toolbar-group">
              <input id="us-search-input" class="us-input" placeholder="搜索文件名..." style="width:190px;" />
              <button type="button" class="us-btn" id="us-search-btn">搜索</button>
              <button type="button" class="us-btn" id="us-clear-search-btn" style="display:none;">清除</button>
              <select id="us-type-filter" class="us-input" aria-label="文件类型">
                <option value="">全部类型</option>
                <option value="image">仅图片</option>
                <option value="video">仅视频</option>
              </select>
              <select id="us-sort-select" class="us-input" aria-label="排序方式">
                <option value="newest">最新上传</option>
                <option value="oldest">最早上传</option>
                <option value="name_asc">名称 A-Z</option>
                <option value="name_desc">名称 Z-A</option>
                <option value="size_desc">体积从大到小</option>
                <option value="size_asc">体积从小到大</option>
              </select>
              <select id="us-link-mode" class="us-input" aria-label="复制链接格式">
                <option value="url">链接：URL</option>
                <option value="md">链接：Markdown</option>
                <option value="html">链接：HTML</option>
                <option value="bbcode">链接：BBCode</option>
              </select>
            </div>
            <div class="us-fm-toolbar-group">
              <div class="us-view-toggle" role="group" aria-label="视图切换">
                <button type="button" id="us-view-grid" title="网格视图">${US_ICONS.grid}<span>网格</span></button>
                <button type="button" id="us-view-list" title="列表视图">${US_ICONS.list}<span>列表</span></button>
              </div>
              <button type="button" class="us-btn" id="us-refresh-btn">刷新</button>
            </div>
          </div>

          <div class="us-batch-bar" id="us-batch-bar" style="margin-bottom:12px;">
            <div class="us-row">
              <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                <input type="checkbox" id="us-select-all-cb" />
                <span>全选本页</span>
              </label>
              <button type="button" class="us-btn" id="us-invert-select-btn" style="padding:3px 8px;font-size:12px;">反选</button>
              <span id="us-selected-count" class="us-hint">未选择文件</span>
            </div>
            <div class="us-row">
              <button type="button" class="us-btn" id="us-batch-copy-btn" style="padding:4px 9px;font-size:12px;">批量复制链接</button>
              <button type="button" class="us-btn" id="us-batch-move-btn" style="padding:4px 9px;font-size:12px;">批量移动</button>
              <button type="button" class="us-btn us-btn-danger" id="us-batch-delete-btn" style="padding:4px 9px;font-size:12px;">批量删除</button>
            </div>
          </div>

          <div id="us-dirs-bar" class="us-dirs-grid" style="display:none;"></div>
          <div id="us-files-container"></div>
          <div class="us-pagination" id="us-pagination" style="display:none;"></div>
        </div>
      </div>
    `;

    if (oauthOk) showToast(oauthOk, 'ok');
    if (oauthErr) showToast(oauthErr, 'error');

    /** @type {HTMLElement} */ (root.querySelector('#us-home-badge')).textContent = `专属目录：${user.homeDir}`;
    /** @type {HTMLElement} */ (root.querySelector('#us-vip-summary')).textContent = formatVipSummary(user.vip);
    /** @type {HTMLElement} */ (root.querySelector('#us-vip-detail')).textContent = `已邀请 ${user.referralCount || 0} 人 · VIP1(1) / VIP2(4) / VIP3(9)`;
    const inviteCodeText = user.inviteCode || '';
    /** @type {HTMLElement} */ (root.querySelector('#us-invite-code')).textContent = inviteCodeText || '暂无';
    const myQuotaBadge = /** @type {HTMLElement} */ (root.querySelector('#us-my-quota-badge'));
    myQuotaBadge.textContent = formatCooldownLabel(currentQuota);

    const curPwdInput = /** @type {HTMLInputElement} */ (root.querySelector('#us-cur-pwd'));
    const pwdHeading = /** @type {HTMLElement} */ (root.querySelector('#us-pwd-heading'));
    function syncPasswordFormState() {
        const hasPwd = user.hasPassword !== false;
        pwdHeading.textContent = hasPwd ? '修改密码' : '设置登录密码';
        curPwdInput.style.display = hasPwd ? '' : 'none';
        curPwdInput.required = hasPwd;
    }
    syncPasswordFormState();

    const settingsCard = /** @type {HTMLElement} */ (root.querySelector('#us-settings-card'));
    const bindingsHost = /** @type {HTMLElement} */ (root.querySelector('#us-oauth-bindings'));
    async function renderOAuthBindings() {
        const providers = await fetchOAuthProviders();
        const linkedList = Array.isArray(user.oauthProviders) ? user.oauthProviders : [];
        bindingsHost.replaceChildren();
        for (const p of providers) {
            const linked = linkedList.find(item => item.provider === p.id);
            const row = document.createElement('div');
            row.className = 'us-bind-row';
            const left = document.createElement('div');
            left.className = 'us-row';
            const pill = document.createElement('span');
            pill.className = 'us-provider-pill';
            pill.innerHTML = `${US_ICONS[p.id] || ''}<span>${p.name}</span>`;
            const status = document.createElement('span');
            status.className = 'us-hint';
            status.textContent = linked
                ? `已绑定：${linked.displayName || linked.username || p.name}`
                : (p.enabled ? '未绑定' : '未绑定（管理员未配置密钥）');
            left.append(pill, status);

            const right = document.createElement('div');
            right.className = 'us-row';
            if (linked) {
                const unlinkBtn = document.createElement('button');
                unlinkBtn.type = 'button';
                unlinkBtn.className = 'us-btn us-btn-danger';
                unlinkBtn.textContent = '解绑';
                unlinkBtn.addEventListener('click', async () => {
                    const ok = await openConfirmDialog({
                        title: `解绑 ${p.name} 账号`,
                        message: `确认解除与 ${p.name} 账号的绑定？解绑后将无法使用该平台一键登录。`,
                        detail: linked.displayName || linked.username || p.name,
                        confirmText: '确认解绑',
                        danger: true,
                    });
                    if (!ok) return;
                    const r = await fetch('/api/user/oauth/unlink', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'same-origin',
                        body: JSON.stringify({ provider: p.id }),
                    });
                    const d = await r.json().catch(() => ({}));
                    if (!r.ok) {
                        showToast(d.error || '解绑失败', 'error');
                        return;
                    }
                    user = d.user;
                    showToast(`已解绑 ${p.name}`, 'ok');
                    renderOAuthBindings();
                });
                right.appendChild(unlinkBtn);
            } else if (p.enabled) {
                const bindLink = document.createElement('a');
                bindLink.className = 'us-btn us-btn-primary';
                bindLink.href = `/api/auth/oauth/${encodeURIComponent(p.id)}?mode=bind&returnTo=/my-files`;
                bindLink.textContent = '立即绑定';
                right.appendChild(bindLink);
            } else {
                const disabledBtn = document.createElement('button');
                disabledBtn.type = 'button';
                disabledBtn.className = 'us-btn';
                disabledBtn.disabled = true;
                disabledBtn.style.opacity = '0.5';
                disabledBtn.textContent = '待配置';
                right.appendChild(disabledBtn);
            }
            row.append(left, right);
            bindingsHost.appendChild(row);
        }
    }

    root.querySelector('#us-toggle-settings-btn')?.addEventListener('click', () => {
        const opening = settingsCard.style.display === 'none';
        settingsCard.style.display = opening ? 'block' : 'none';
        if (opening) renderOAuthBindings();
    });
    if (oauthOk || oauthErr) {
        settingsCard.style.display = 'block';
        renderOAuthBindings();
    }

    root.querySelector('#us-change-pwd-form')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const currentPassword = curPwdInput.value;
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
        user.hasPassword = true;
        syncPasswordFormState();
        /** @type {HTMLFormElement} */ (event.target).reset();
        showToast(d.message || '密码保存成功', 'ok');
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

    const breadcrumbsEl = /** @type {HTMLElement} */ (root.querySelector('#us-breadcrumbs'));
    const dirsBar = /** @type {HTMLElement} */ (root.querySelector('#us-dirs-bar'));
    const filesContainer = /** @type {HTMLElement} */ (root.querySelector('#us-files-container'));
    const paginationEl = /** @type {HTMLElement} */ (root.querySelector('#us-pagination'));
    const selectAllCb = /** @type {HTMLInputElement} */ (root.querySelector('#us-select-all-cb'));
    const selectedCountEl = /** @type {HTMLElement} */ (root.querySelector('#us-selected-count'));
    const viewGridBtn = /** @type {HTMLButtonElement} */ (root.querySelector('#us-view-grid'));
    const viewListBtn = /** @type {HTMLButtonElement} */ (root.querySelector('#us-view-list'));
    const clearSearchBtn = /** @type {HTMLButtonElement} */ (root.querySelector('#us-clear-search-btn'));
    const searchInput = /** @type {HTMLInputElement} */ (root.querySelector('#us-search-input'));
    const dropzone = /** @type {HTMLElement} */ (root.querySelector('#us-fm-dropzone'));

    function syncViewToggle() {
        viewGridBtn.classList.toggle('is-active', viewMode === 'grid');
        viewListBtn.classList.toggle('is-active', viewMode === 'list');
    }
    syncViewToggle();

    function syncSelectionUI() {
        const count = selectedIds.size;
        selectedCountEl.textContent = count > 0 ? `已选 ${count} 个文件` : `本页共 ${currentFiles.length} 个 / 总计 ${totalCount} 个`;
        selectAllCb.checked = currentFiles.length > 0 && currentFiles.every(f => selectedIds.has(f.name));
        selectAllCb.indeterminate = count > 0 && !selectAllCb.checked;
    }

    function renderBreadcrumbs() {
        breadcrumbsEl.replaceChildren();
        const crumbs = buildFolderBreadcrumbs(user.homeDir, currentDir);
        crumbs.forEach((crumb, idx) => {
            if (idx > 0) {
                const sep = document.createElement('span');
                sep.className = 'us-crumb-sep';
                sep.textContent = '/';
                breadcrumbsEl.appendChild(sep);
            }
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `us-crumb${idx === crumbs.length - 1 ? ' is-current' : ''}`;
            btn.textContent = crumb.label;
            if (idx < crumbs.length - 1) {
                btn.addEventListener('click', () => {
                    currentDir = crumb.path;
                    pageIndex = 0;
                    loadFiles();
                });
            }
            breadcrumbsEl.appendChild(btn);
        });
    }

    /**
     * @param {number} startIndex
     */
    function openLightbox(startIndex) {
        let index = startIndex;
        const overlay = document.createElement('div');
        overlay.className = 'us-lightbox';
        overlay.innerHTML = `
          <div class="us-lightbox-panel" role="dialog" aria-modal="true">
            <div class="us-row" style="justify-content:space-between;">
              <strong id="us-lb-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:70%;"></strong>
              <div class="us-row">
                <button type="button" class="us-btn" id="us-lb-prev">上一张</button>
                <button type="button" class="us-btn" id="us-lb-next">下一张</button>
                <button type="button" class="us-btn" id="us-lb-close">关闭</button>
              </div>
            </div>
            <div class="us-lightbox-stage" id="us-lb-stage"></div>
            <div class="us-fm-meta" id="us-lb-meta"></div>
            <div class="us-row" id="us-lb-copy-row"></div>
          </div>
        `;
        const close = () => {
            document.removeEventListener('keydown', onKey);
            overlay.remove();
        };
        const onKey = (e) => {
            if (e.key === 'Escape') close();
            else if (e.key === 'ArrowLeft' && index > 0) {
                index -= 1;
                render();
            } else if (e.key === 'ArrowRight' && index < currentFiles.length - 1) {
                index += 1;
                render();
            }
        };
        const render = () => {
            const item = currentFiles[index];
            if (!item) return close();
            const fileId = item.name;
            const meta = item.metadata || {};
            const fileName = meta.FileName || fileId.split('/').pop();
            const fullUrl = `${location.origin}/file/${encodeFileId(fileId)}`;
            const fileType = String(meta.FileType || '');

            /** @type {HTMLElement} */ (overlay.querySelector('#us-lb-title')).textContent = `${fileName} (${index + 1}/${currentFiles.length})`;
            const stage = /** @type {HTMLElement} */ (overlay.querySelector('#us-lb-stage'));
            stage.replaceChildren();
            if (fileType.startsWith('image/')) {
                const img = document.createElement('img');
                img.src = fullUrl;
                img.alt = fileName;
                stage.appendChild(img);
            } else if (fileType.startsWith('video/')) {
                const video = document.createElement('video');
                video.src = fullUrl;
                video.controls = true;
                stage.appendChild(video);
            } else {
                const link = document.createElement('a');
                link.className = 'us-btn us-btn-primary';
                link.href = fullUrl;
                link.target = '_blank';
                link.rel = 'noopener';
                link.textContent = '在新标签页打开文件';
                stage.appendChild(link);
            }

            /** @type {HTMLElement} */ (overlay.querySelector('#us-lb-meta')).textContent = `${fileId} · ${formatFileSize(meta)} · ${formatShortTime(meta.TimeStamp || meta.UploadTimestamp)}`;
            /** @type {HTMLButtonElement} */ (overlay.querySelector('#us-lb-prev')).disabled = index <= 0;
            /** @type {HTMLButtonElement} */ (overlay.querySelector('#us-lb-next')).disabled = index >= currentFiles.length - 1;

            const copyRow = /** @type {HTMLElement} */ (overlay.querySelector('#us-lb-copy-row'));
            copyRow.replaceChildren();
            /** @type {Array<{ label: string, mode: 'url' | 'md' | 'html' | 'bbcode' }>} */
            const modes = [
                { label: '复制 URL', mode: 'url' },
                { label: 'Markdown', mode: 'md' },
                { label: 'HTML', mode: 'html' },
                { label: 'BBCode', mode: 'bbcode' },
            ];
            for (const m of modes) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = m.mode === 'url' ? 'us-btn us-btn-primary' : 'us-btn';
                btn.textContent = m.label;
                btn.addEventListener('click', async () => {
                    await navigator.clipboard?.writeText(formatLinkByMode(fullUrl, fileName, m.mode));
                    showToast(`已复制 ${m.label}`, 'ok');
                });
                copyRow.appendChild(btn);
            }
            const openBtn = document.createElement('a');
            openBtn.className = 'us-btn';
            openBtn.href = fullUrl;
            openBtn.target = '_blank';
            openBtn.rel = 'noopener';
            openBtn.textContent = '新窗口打开';
            copyRow.appendChild(openBtn);
        };

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) close();
        });
        overlay.querySelector('#us-lb-close')?.addEventListener('click', close);
        overlay.querySelector('#us-lb-prev')?.addEventListener('click', () => {
            if (index > 0) {
                index -= 1;
                render();
            }
        });
        overlay.querySelector('#us-lb-next')?.addEventListener('click', () => {
            if (index < currentFiles.length - 1) {
                index += 1;
                render();
            }
        });
        document.addEventListener('keydown', onKey);
        document.body.appendChild(overlay);
        render();
    }

    function bindFileActionButtons(item, copyBtn, renameBtn, moveBtn, delBtn) {
        const fileId = item.name;
        const meta = item.metadata || {};
        const fileName = meta.FileName || fileId.split('/').pop();
        const fullUrl = `${location.origin}/file/${encodeFileId(fileId)}`;

        copyBtn.addEventListener('click', async () => {
            await navigator.clipboard?.writeText(formatLinkByMode(fullUrl, fileName, linkMode));
            showToast(`已复制链接（${linkMode.toUpperCase()}）`, 'ok');
        });
        renameBtn.addEventListener('click', async () => {
            const fileType = String(meta.FileType || '');
            const next = await openRenameDialog({
                fileId,
                fileName,
                fileType,
                sizeLabel: formatFileSize(meta),
                thumbUrl: fileType.startsWith('image/') ? `/file/${encodeFileId(fileId)}` : '',
            });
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
        moveBtn.addEventListener('click', async () => {
            const dist = await openMoveDialog({
                title: '移动文件',
                subtitle: fileName,
                homeDir: user.homeDir,
                currentDir,
                suggestions: currentSubDirs,
            });
            if (!dist) return;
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
        delBtn.addEventListener('click', async () => {
            const ok = await openConfirmDialog({
                title: '删除文件',
                message: '确认永久删除该文件？此操作不可撤销。',
                detail: fileName,
                confirmText: '确认删除',
                danger: true,
            });
            if (!ok) return;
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
    }

    function renderFiles() {
        filesContainer.replaceChildren();
        syncSelectionUI();
        if (currentFiles.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'us-empty-state';
            empty.textContent = searchKeyword
                ? `在当前目录未找到包含「${searchKeyword}」的文件。`
                : '这个目录里还没有文件，点击「上传到此目录」或直接拖入文件即可上传。';
            filesContainer.appendChild(empty);
            return;
        }

        if (viewMode === 'list') {
            const wrap = document.createElement('div');
            wrap.className = 'us-table-wrap';
            const table = document.createElement('table');
            table.className = 'us-table';
            table.innerHTML = '<thead><tr><th style="width:32px;"></th><th style="width:56px;">预览</th><th>文件名</th><th>类型</th><th>体积</th><th>上传时间</th><th>操作</th></tr></thead><tbody></tbody>';
            const tbody = /** @type {HTMLElement} */ (table.querySelector('tbody'));
            currentFiles.forEach((item, idx) => {
                const fileId = item.name;
                const meta = item.metadata || {};
                const fileName = meta.FileName || fileId.split('/').pop();
                const fileType = String(meta.FileType || '');
                const tr = document.createElement('tr');
                tr.innerHTML = '<td></td><td></td><td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></td><td></td><td></td><td style="white-space:nowrap;"></td><td class="us-actions"></td>';
                const tds = tr.querySelectorAll('td');
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = selectedIds.has(fileId);
                cb.addEventListener('change', () => {
                    if (cb.checked) selectedIds.add(fileId);
                    else selectedIds.delete(fileId);
                    syncSelectionUI();
                });
                tds[0].appendChild(cb);

                if (fileType.startsWith('image/')) {
                    const img = document.createElement('img');
                    img.className = 'us-fm-list-thumb';
                    img.loading = 'lazy';
                    img.src = `/file/${encodeFileId(fileId)}`;
                    img.alt = fileName;
                    img.addEventListener('click', () => openLightbox(idx));
                    tds[1].appendChild(img);
                } else {
                    const badge = document.createElement('div');
                    badge.className = 'us-fm-list-thumb-empty';
                    badge.textContent = (fileType.split('/')[1] || 'FILE').slice(0, 4).toUpperCase();
                    badge.addEventListener('click', () => openLightbox(idx));
                    tds[1].appendChild(badge);
                }

                tds[2].textContent = fileName;
                tds[2].title = fileId;
                tds[3].textContent = fileType || '-';
                tds[4].textContent = formatFileSize(meta);
                tds[5].textContent = formatShortTime(meta.TimeStamp || meta.UploadTimestamp);

                const copyBtn = document.createElement('button');
                copyBtn.type = 'button';
                copyBtn.className = 'us-btn';
                copyBtn.textContent = '复制';
                const renameBtn = document.createElement('button');
                renameBtn.type = 'button';
                renameBtn.className = 'us-btn';
                renameBtn.textContent = '重命名';
                const moveBtn = document.createElement('button');
                moveBtn.type = 'button';
                moveBtn.className = 'us-btn';
                moveBtn.textContent = '移动';
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'us-btn us-btn-danger';
                delBtn.textContent = '删除';
                bindFileActionButtons(item, copyBtn, renameBtn, moveBtn, delBtn);
                tds[6].append(copyBtn, renameBtn, moveBtn, delBtn);
                tbody.appendChild(tr);
            });
            wrap.appendChild(table);
            filesContainer.appendChild(wrap);
            return;
        }

        const grid = document.createElement('div');
        grid.className = 'us-fm-grid';
        currentFiles.forEach((item, idx) => {
            const fileId = item.name;
            const meta = item.metadata || {};
            const fileName = meta.FileName || fileId.split('/').pop();
            const fileType = String(meta.FileType || '');
            const extLabel = (fileType.split('/')[1] || fileName.split('.').pop() || 'FILE').slice(0, 6).toUpperCase();

            const card = document.createElement('div');
            card.className = `us-fm-card${selectedIds.has(fileId) ? ' is-selected' : ''}`;

            const cover = document.createElement('div');
            cover.className = 'us-fm-cover';
            cover.addEventListener('click', (e) => {
                if (e.target instanceof HTMLElement && e.target.closest('.us-fm-check')) return;
                openLightbox(idx);
            });

            if (fileType.startsWith('image/')) {
                const img = document.createElement('img');
                img.loading = 'lazy';
                img.src = `/file/${encodeFileId(fileId)}`;
                img.alt = fileName;
                cover.appendChild(img);
            } else {
                const fb = document.createElement('div');
                fb.className = 'us-fm-cover-fallback';
                fb.textContent = fileType.startsWith('video/') ? 'VIDEO' : extLabel;
                cover.appendChild(fb);
            }

            const checkLabel = document.createElement('label');
            checkLabel.className = 'us-fm-check';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = selectedIds.has(fileId);
            checkbox.addEventListener('change', () => {
                if (checkbox.checked) selectedIds.add(fileId);
                else selectedIds.delete(fileId);
                card.classList.toggle('is-selected', checkbox.checked);
                syncSelectionUI();
            });
            checkLabel.appendChild(checkbox);
            cover.appendChild(checkLabel);

            const tag = document.createElement('span');
            tag.className = 'us-fm-type-tag';
            tag.textContent = extLabel;
            cover.appendChild(tag);

            const body = document.createElement('div');
            body.className = 'us-fm-body';
            const title = document.createElement('div');
            title.className = 'us-fm-title';
            title.textContent = fileName;
            title.title = fileId;

            const metaLine = document.createElement('div');
            metaLine.className = 'us-fm-meta';
            const sizeSpan = document.createElement('span');
            sizeSpan.textContent = formatFileSize(meta);
            const timeSpan = document.createElement('span');
            timeSpan.textContent = formatShortTime(meta.TimeStamp || meta.UploadTimestamp).split(' ')[0];
            metaLine.append(sizeSpan, timeSpan);

            const actions = document.createElement('div');
            actions.className = 'us-fm-actions';
            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'us-btn';
            copyBtn.textContent = '复制';
            const renameBtn = document.createElement('button');
            renameBtn.type = 'button';
            renameBtn.className = 'us-btn';
            renameBtn.textContent = '改名';
            const moveBtn = document.createElement('button');
            moveBtn.type = 'button';
            moveBtn.className = 'us-btn';
            moveBtn.textContent = '移动';
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'us-btn us-btn-danger';
            delBtn.textContent = '删除';
            bindFileActionButtons(item, copyBtn, renameBtn, moveBtn, delBtn);
            actions.append(copyBtn, renameBtn, moveBtn, delBtn);

            body.append(title, metaLine, actions);
            card.append(cover, body);
            grid.appendChild(card);
        });
        filesContainer.appendChild(grid);
    }

    function renderPagination() {
        const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
        if (totalCount <= pageSize) {
            paginationEl.style.display = 'none';
            return;
        }
        paginationEl.style.display = 'flex';
        paginationEl.replaceChildren();
        const info = document.createElement('span');
        info.textContent = `第 ${pageIndex + 1} / ${totalPages} 页 · 共 ${totalCount} 个文件`;
        const btns = document.createElement('div');
        btns.className = 'us-row';
        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'us-btn';
        prevBtn.textContent = '上一页';
        prevBtn.disabled = pageIndex <= 0;
        prevBtn.addEventListener('click', () => {
            if (pageIndex > 0) {
                pageIndex -= 1;
                loadFiles();
            }
        });
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'us-btn';
        nextBtn.textContent = '下一页';
        nextBtn.disabled = pageIndex >= totalPages - 1;
        nextBtn.addEventListener('click', () => {
            if (pageIndex < totalPages - 1) {
                pageIndex += 1;
                loadFiles();
            }
        });
        btns.append(prevBtn, nextBtn);
        paginationEl.append(info, btns);
    }

    async function loadFiles() {
        renderBreadcrumbs();
        selectedIds.clear();
        const params = new URLSearchParams({
            dir: currentDir,
            start: String(pageIndex * pageSize),
            count: String(pageSize),
        });
        if (searchKeyword) params.set('search', searchKeyword);
        if (fileTypeFilter) params.set('fileType', fileTypeFilter);

        const res = await fetch(`/api/user/files?${params.toString()}`, { credentials: 'same-origin' });
        if (!res.ok) {
            showToast('读取文件列表失败');
            return;
        }
        const data = await res.json();
        totalCount = Number(data.totalCount) || 0;
        currentFiles = sortUserFiles(data.files || [], sortBy);

        const dirs = Array.isArray(data.directories) ? data.directories : [];
        currentSubDirs = dirs.map(d => String(d || '').replace(/\/+$/, '')).filter(Boolean);
        dirsBar.replaceChildren();
        if (dirs.length > 0) {
            dirsBar.style.display = 'grid';
            for (const dir of dirs) {
                const cleanDir = String(dir || '').replace(/\/+$/, '');
                const label = cleanDir.split('/').pop() || cleanDir;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'us-dir-card';
                btn.title = cleanDir;
                btn.innerHTML = `${US_ICONS.folder}<span></span>`;
                /** @type {HTMLElement} */ (btn.querySelector('span')).textContent = label;
                btn.addEventListener('click', () => {
                    currentDir = cleanDir;
                    pageIndex = 0;
                    loadFiles();
                });
                dirsBar.appendChild(btn);
            }
        } else {
            dirsBar.style.display = 'none';
        }

        renderFiles();
        renderPagination();
    }

    async function uploadFileList(files) {
        if (!files.length) return;
        const freshQuota = await refreshQuota();
        if (freshQuota) currentQuota = freshQuota;
        const limitMsg = validateBatchSelectionCount(files.length, currentQuota, Date.now());
        if (limitMsg) {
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
        const afterQuota = await refreshQuota();
        if (afterQuota) currentQuota = afterQuota;
        myQuotaBadge.textContent = formatCooldownLabel(currentQuota);
        showToast(`上传完成：${okCount}/${files.length}`, okCount === files.length ? 'ok' : 'error');
        loadFiles();
    }

    const triggerSearch = () => {
        searchKeyword = searchInput.value.trim();
        clearSearchBtn.style.display = searchKeyword ? '' : 'none';
        pageIndex = 0;
        loadFiles();
    };
    root.querySelector('#us-search-btn')?.addEventListener('click', triggerSearch);
    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            triggerSearch();
        }
    });
    clearSearchBtn.addEventListener('click', () => {
        searchInput.value = '';
        triggerSearch();
    });
    root.querySelector('#us-type-filter')?.addEventListener('change', (e) => {
        fileTypeFilter = /** @type {HTMLSelectElement} */ (e.target).value;
        pageIndex = 0;
        loadFiles();
    });
    root.querySelector('#us-sort-select')?.addEventListener('change', (e) => {
        sortBy = /** @type {any} */ (/** @type {HTMLSelectElement} */ (e.target).value);
        currentFiles = sortUserFiles(currentFiles, sortBy);
        renderFiles();
    });
    root.querySelector('#us-link-mode')?.addEventListener('change', (e) => {
        linkMode = /** @type {any} */ (/** @type {HTMLSelectElement} */ (e.target).value);
    });
    viewGridBtn.addEventListener('click', () => {
        viewMode = 'grid';
        try { localStorage.setItem('us_myfiles_view', 'grid'); } catch { /* ignore */ }
        syncViewToggle();
        renderFiles();
    });
    viewListBtn.addEventListener('click', () => {
        viewMode = 'list';
        try { localStorage.setItem('us_myfiles_view', 'list'); } catch { /* ignore */ }
        syncViewToggle();
        renderFiles();
    });
    root.querySelector('#us-refresh-btn')?.addEventListener('click', loadFiles);

    selectAllCb.addEventListener('change', () => {
        if (selectAllCb.checked) {
            currentFiles.forEach(f => selectedIds.add(f.name));
        } else {
            selectedIds.clear();
        }
        renderFiles();
    });
    root.querySelector('#us-invert-select-btn')?.addEventListener('click', () => {
        currentFiles.forEach(f => {
            if (selectedIds.has(f.name)) selectedIds.delete(f.name);
            else selectedIds.add(f.name);
        });
        renderFiles();
    });
    root.querySelector('#us-batch-copy-btn')?.addEventListener('click', async () => {
        if (selectedIds.size === 0) {
            showToast('请先勾选要复制链接的文件');
            return;
        }
        const lines = currentFiles
            .filter(f => selectedIds.has(f.name))
            .map(f => {
                const name = f.metadata?.FileName || f.name.split('/').pop();
                const url = `${location.origin}/file/${encodeFileId(f.name)}`;
                return formatLinkByMode(url, name, linkMode);
            });
        await navigator.clipboard?.writeText(lines.join('\n'));
        showToast(`已复制 ${lines.length} 条链接`, 'ok');
    });
    root.querySelector('#us-batch-move-btn')?.addEventListener('click', async () => {
        if (selectedIds.size === 0) {
            showToast('请先勾选要移动的文件');
            return;
        }
        const dist = await openMoveDialog({
            title: `批量移动 ${selectedIds.size} 个文件`,
            homeDir: user.homeDir,
            currentDir,
            suggestions: currentSubDirs,
        });
        if (!dist) return;
        let okCount = 0;
        for (const id of [...selectedIds]) {
            const r = await fetch(`/api/user/files/move/${encodeFileId(id)}?dist=${encodeURIComponent(dist)}`, {
                method: 'POST',
                credentials: 'same-origin',
            });
            if (r.ok) okCount += 1;
        }
        showToast(`已移动 ${okCount}/${selectedIds.size} 个文件`, okCount === selectedIds.size ? 'ok' : 'error');
        loadFiles();
    });
    root.querySelector('#us-batch-delete-btn')?.addEventListener('click', async () => {
        if (selectedIds.size === 0) {
            showToast('请先勾选要删除的文件');
            return;
        }
        const ok = await openConfirmDialog({
            title: '批量删除文件',
            message: `确认永久删除选中的 ${selectedIds.size} 个文件？此操作不可撤销。`,
            confirmText: `删除 ${selectedIds.size} 个文件`,
            danger: true,
        });
        if (!ok) return;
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

    root.querySelector('#us-logout-btn')?.addEventListener('click', async () => {
        await fetch('/api/auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ authType: 'user' }),
        });
        cachedSession = null;
        clearUserUploadFolderOnLogout(user.homeDir);
        history.pushState({}, '', '/');
    });

    root.querySelector('#us-upload-input')?.addEventListener('change', async (e) => {
        const input = /** @type {HTMLInputElement} */ (e.target);
        const files = [...(input.files || [])];
        input.value = '';
        await uploadFileList(files);
    });

    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', (e) => {
        if (e.target === dropzone) dropzone.classList.remove('is-dragover');
    });
    dropzone.addEventListener('drop', async (e) => {
        e.preventDefault();
        dropzone.classList.remove('is-dragover');
        const files = [...(e.dataTransfer?.files || [])];
        await uploadFileList(files);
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

        const wrap = document.createElement('div');
        wrap.className = 'us-table-wrap';
        const table = document.createElement('table');
        table.className = 'us-table';
        table.innerHTML = '<thead><tr><th>用户名</th><th>显示名称</th><th>登录方式</th><th>专属文件夹</th><th>VIP 等级</th><th>有效拉新</th><th>邀请码</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody></tbody>';
        const tbody = /** @type {HTMLElement} */ (table.querySelector('tbody'));

        for (const u of users) {
            const tr = document.createElement('tr');
            const statusText = u.enabled !== false ? '启用' : '已禁用';
            const vipTier = u.vip?.tier || 'VIP0';
            tr.innerHTML = `
              <td><code style="font-weight:600;"></code></td>
              <td></td>
              <td><div class="us-provider-pills"></div></td>
              <td><code></code></td>
              <td></td>
              <td></td>
              <td><code></code></td>
              <td></td>
              <td style="white-space:nowrap;"></td>
              <td class="us-actions"></td>
            `;
            const tds = tr.querySelectorAll('td');
            tds[0].querySelector('code').textContent = u.username;
            tds[1].textContent = u.displayName || u.username;

            const pillsBox = tds[2].querySelector('.us-provider-pills');
            if (u.hasPassword !== false) {
                const localPill = document.createElement('span');
                localPill.className = 'us-provider-pill';
                localPill.textContent = '密码';
                pillsBox.appendChild(localPill);
            }
            for (const p of (Array.isArray(u.oauthProviders) ? u.oauthProviders : [])) {
                const pill = document.createElement('span');
                pill.className = 'us-provider-pill';
                const label = OAUTH_META.find(m => m.id === p.provider)?.name || p.provider;
                pill.title = p.displayName || p.username || label;
                pill.innerHTML = `${US_ICONS[p.provider] || ''}<span>${label}</span>`;
                pillsBox.appendChild(pill);
            }

            tds[3].querySelector('code').textContent = u.homeDir;
            tds[4].textContent = `${vipTier} (${u.vip?.maxFiles ?? 15}/${u.vip?.cooldownSec ?? 15}s)`;
            tds[5].textContent = String(u.referralCount || 0);
            tds[6].querySelector('code').textContent = u.inviteCode || '-';
            tds[7].textContent = statusText;
            tds[8].textContent = formatDate(u.createdAt);

            const actionCell = tds[9];
            const refBtn = document.createElement('button');
            refBtn.type = 'button';
            refBtn.className = 'us-btn';
            refBtn.textContent = '调拉新';
            refBtn.addEventListener('click', async () => {
                const raw = await openInputDialog({
                    title: '调整有效拉新人数',
                    subtitle: `用户：${u.username}`,
                    label: '有效拉新人数',
                    type: 'number',
                    value: String(u.referralCount || 0),
                    placeholder: '输入非负整数',
                    confirmText: '保存设置',
                    hint: (v) => {
                        const n = Math.floor(Number(v) || 0);
                        if (n >= 9) return '对应等级：VIP3（30个 / 6s）';
                        if (n >= 4) return '对应等级：VIP2（25个 / 8s）';
                        if (n >= 1) return '对应等级：VIP1（20个 / 10s）';
                        return '对应等级：VIP0（15个 / 15s）';
                    },
                    validate: (v) => {
                        if (v.trim() === '') return '请输入数字';
                        const n = Number(v);
                        return Number.isInteger(n) && n >= 0 ? null : '请输入非负整数';
                    },
                });
                if (raw === null) return;
                const val = Number(raw);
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
                const nextPwd = await openInputDialog({
                    title: '重置用户密码',
                    subtitle: `用户：${u.username}`,
                    label: '新密码',
                    type: 'password',
                    placeholder: '8-128位，含字母+数字，不含用户名',
                    confirmText: '更新密码',
                    hint: () => '不能与最近 6 个密码相同',
                    validate: (val) => validatePasswordInput(val, u.username),
                });
                if (!nextPwd) return;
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
                const ok = await openConfirmDialog({
                    title: '删除用户',
                    message: '确认删除该用户账号？删除后其已有文件将被保留，但无法再登录。',
                    detail: `${u.username} (${u.homeDir})`,
                    confirmText: '确认删除',
                    danger: true,
                });
                if (!ok) return;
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

        wrap.appendChild(table);
        container.replaceChildren(wrap);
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

/** @type {typeof history.replaceState | null} */
let rawReplaceState = null;

/**
 * 静默更新当前 URL（例如清理一次性查询参数），不触发路由重挂载
 * @param {string} url
 */
function replaceUrlSilently(url) {
    if (typeof history === 'undefined') return;
    if (rawReplaceState) {
        rawReplaceState.call(history, history.state, '', url);
    } else {
        history.replaceState(history.state, '', url);
    }
}

/**
 * 清理地址栏中的一次性 OAuth 查询参数，并防止 Vue Router 异步初始化将其写回
 * @param {string[]} [keys]
 */
function stripOAuthQueryParams(keys = ['oauth_ok', 'oauth_error', 'oauth_bind_complete']) {
    if (typeof location === 'undefined') return;
    const expectedPath = location.pathname;
    const cleanNow = () => {
        if (location.pathname !== expectedPath) return;
        const p = new URLSearchParams(location.search);
        let changed = false;
        for (const k of keys) {
            if (p.has(k)) {
                p.delete(k);
                changed = true;
            }
        }
        if (changed) {
            const nextSearch = p.toString();
            replaceUrlSilently(`${location.pathname}${nextSearch ? `?${nextSearch}` : ''}`);
        }
    };
    cleanNow();
    if (typeof window !== 'undefined') {
        window.setTimeout(cleanNow, 300);
        window.setTimeout(cleanNow, 1200);
    }
}

function boot() {
    installErrorCapture();
    installUploadInterceptor();
    const push = history.pushState;
    history.pushState = function () {
        const prevPath = location.pathname;
        const result = push.apply(this, arguments);
        if (location.pathname !== prevPath) {
            syncRoute();
        }
        return result;
    };
    const replace = history.replaceState;
    rawReplaceState = replace;
    history.replaceState = function () {
        const prevPath = location.pathname;
        const result = replace.apply(this, arguments);
        if (location.pathname !== prevPath) {
            syncRoute();
        }
        return result;
    };
    window.addEventListener('popstate', syncRoute);
    syncRoute();
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
}
