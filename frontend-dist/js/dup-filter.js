const MODAL_ID = 'dup-filter-modal';
const TRIGGER_ID = 'dup-filter-trigger-btn';
const STYLE_ID = 'dup-filter-styles';
const DEFAULT_PAGE_SIZE = 40;
const USER_DIR_PREFIXES = ['users/', 'user/'];

export function isDashboardPath(pathname) {
    const clean = String(pathname || '').replace(/\/+$/, '');
    return clean === '/dashboard' || clean.startsWith('/dashboard/');
}

export function isUserFolderPath(fileIdOrDir) {
    const clean = String(fileIdOrDir || '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .toLowerCase();
    if (!clean) return false;
    return USER_DIR_PREFIXES.some((prefix) => clean.startsWith(prefix) || clean === prefix.slice(0, -1));
}

export function formatBytes(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let idx = 0;
    let current = value;
    while (current >= 1024 && idx < units.length - 1) {
        current /= 1024;
        idx += 1;
    }
    return `${current >= 10 || idx === 0 ? current.toFixed(0) : current.toFixed(2)} ${units[idx]}`;
}

export function formatTimestamp(ts) {
    const value = Number(ts);
    if (!Number.isFinite(value) || value <= 0) return '未知时间';
    try {
        const d = new Date(value);
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } catch {
        return '未知时间';
    }
}

export function buildDuplicatesApiUrl({ mode = 'smart', scope = 'images', dir = '', includeUsers = false } = {}) {
    const params = new URLSearchParams();
    params.set('mode', mode);
    params.set('scope', scope);
    if (includeUsers) {
        params.set('includeUsers', 'true');
    } else {
        params.set('includeUsers', 'false');
    }
    const trimmedDir = String(dir || '').trim();
    if (trimmedDir) {
        params.set('dir', trimmedDir);
    }
    return `/api/manage/dedup/duplicates?${params.toString()}`;
}

export function buildDeleteUrl(fileId) {
    const encoded = String(fileId || '')
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/');
    return `/api/manage/delete/${encoded}`;
}

export function selectExtraFileIds(groups, options = {}) {
    const includeUsers = options.includeUsers === true;
    const onlyExactVerified = options.onlyExactVerified === true;
    const groupHashes = options.groupHashes instanceof Map ? options.groupHashes : null;
    const selected = new Set();
    if (!Array.isArray(groups)) return selected;

    for (const group of groups) {
        if (!group || !Array.isArray(group.files) || group.files.length < 2) continue;
        if (onlyExactVerified) {
            const hashInfo = groupHashes?.get(group.key);
            if (!hashInfo || hashInfo.status !== 'exact') {
                continue;
            }
        }
        const keepId = group.keepId || group.files[0].id;
        for (const file of group.files) {
            if (!file || !file.id || file.id === keepId) continue;
            if (!includeUsers && (file.isUserFolder || isUserFolderPath(file.directory) || isUserFolderPath(file.id))) {
                continue;
            }
            selected.add(file.id);
        }
    }
    return selected;
}

export function filterDeletableIds(ids, includeUsers = false) {
    const allowed = [];
    const blocked = [];
    for (const id of ids || []) {
        if (!includeUsers && isUserFolderPath(id)) {
            blocked.push(id);
        } else {
            allowed.push(id);
        }
    }
    return { allowed, blocked };
}

export function classifyHashResults(files, hashMap) {
    const counts = new Map();
    let missing = 0;
    for (const file of files || []) {
        const hash = hashMap.get(file.id);
        if (!hash) {
            missing += 1;
            continue;
        }
        counts.set(hash, (counts.get(hash) || 0) + 1);
    }
    const maxCount = Math.max(0, ...counts.values());
    if (missing === (files || []).length) {
        return { status: 'failed', text: '核验失败' };
    }
    if (counts.size === 1 && missing === 0) {
        return { status: 'exact', text: 'SHA-256 完全相同' };
    }
    if (maxCount >= 2) {
        return { status: 'partial', text: `部分相同 (${maxCount} 张同哈希)` };
    }
    return { status: 'different', text: '内容不同' };
}

function escapeHtml(raw) {
    return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function reasonText(reason) {
    if (reason === 'size+dims') return '大小 + 尺寸';
    if (reason === 'size+name') return '大小 + 文件名';
    if (reason === 'name') return '同名';
    if (reason === 'size') return '同大小';
    return '疑似重复';
}

function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
        #${TRIGGER_ID} {
            position: fixed;
            right: 20px;
            bottom: 20px;
            z-index: 900;
            display: inline-flex;
            align-items: center;
            gap: 6px;
            height: 36px;
            padding: 0 14px;
            border-radius: 999px;
            border: 1px solid rgba(148, 163, 184, 0.35);
            background: rgba(24, 24, 27, 0.92);
            color: #f4f4f5;
            font-size: 13px;
            font-weight: 500;
            cursor: pointer;
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3);
            backdrop-filter: blur(8px);
            transition: transform 0.15s ease, border-color 0.15s ease, background 0.15s ease;
        }
        #${TRIGGER_ID}:hover {
            transform: translateY(-1px);
            border-color: #60a5fa;
            background: rgba(39, 39, 42, 0.96);
        }
        html:not(.dark) #${TRIGGER_ID} {
            background: rgba(255, 255, 255, 0.95);
            color: #18181b;
            border-color: rgba(24, 24, 27, 0.15);
            box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12);
        }
        #${MODAL_ID} {
            position: fixed;
            inset: 0;
            z-index: 9990;
            display: none;
            align-items: center;
            justify-content: center;
            background: rgba(0, 0, 0, 0.65);
            backdrop-filter: blur(4px);
            padding: 20px;
            box-sizing: border-box;
        }
        #${MODAL_ID}.open {
            display: flex;
        }
        .df-panel {
            width: min(1100px, 100%);
            max-height: min(88vh, 880px);
            display: flex;
            flex-direction: column;
            border-radius: 14px;
            border: 1px solid rgba(148, 163, 184, 0.2);
            background: #141417;
            color: #f4f4f5;
            box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
            overflow: hidden;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        html:not(.dark) .df-panel {
            background: #ffffff;
            color: #18181b;
            border-color: rgba(24, 24, 27, 0.12);
        }
        .df-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 14px 18px;
            border-bottom: 1px solid rgba(148, 163, 184, 0.16);
            flex-shrink: 0;
        }
        .df-title {
            font-size: 16px;
            font-weight: 600;
            display: flex;
            align-items: center;
            gap: 8px;
        }
        .df-close {
            border: none;
            background: transparent;
            color: inherit;
            opacity: 0.7;
            font-size: 20px;
            line-height: 1;
            cursor: pointer;
            padding: 4px 8px;
            border-radius: 6px;
        }
        .df-close:hover {
            opacity: 1;
            background: rgba(148, 163, 184, 0.15);
        }
        .df-controls {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 8px;
            padding: 12px 18px;
            border-bottom: 1px solid rgba(148, 163, 184, 0.12);
            flex-shrink: 0;
        }
        .df-select, .df-input {
            height: 32px;
            padding: 0 10px;
            border-radius: 8px;
            border: 1px solid rgba(148, 163, 184, 0.28);
            background: rgba(255, 255, 255, 0.05);
            color: inherit;
            font-size: 12px;
            outline: none;
        }
        .df-input {
            width: 140px;
        }
        .df-toggle {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            height: 32px;
            padding: 0 10px;
            border-radius: 8px;
            border: 1px solid rgba(148, 163, 184, 0.24);
            font-size: 12px;
            cursor: pointer;
            user-select: none;
        }
        .df-toggle.active {
            border-color: rgba(245, 158, 11, 0.65);
            background: rgba(245, 158, 11, 0.12);
            color: #fbbf24;
        }
        html:not(.dark) .df-select, html:not(.dark) .df-input {
            background: #f4f4f5;
            border-color: rgba(24, 24, 27, 0.18);
        }
        .df-btn {
            height: 32px;
            padding: 0 12px;
            border-radius: 8px;
            border: 1px solid rgba(148, 163, 184, 0.28);
            background: rgba(255, 255, 255, 0.06);
            color: inherit;
            font-size: 12px;
            cursor: pointer;
            transition: background 0.15s ease, opacity 0.15s ease;
        }
        .df-btn-sm {
            height: 24px;
            padding: 0 8px;
            font-size: 11px;
            border-radius: 6px;
        }
        .df-btn:hover:not(:disabled) {
            background: rgba(148, 163, 184, 0.2);
        }
        .df-btn:disabled {
            opacity: 0.45;
            cursor: not-allowed;
        }
        .df-btn-primary {
            background: #2563eb;
            border-color: #2563eb;
            color: #fff;
        }
        .df-btn-primary:hover:not(:disabled) {
            background: #1d4ed8;
        }
        .df-btn-danger {
            background: #dc2626;
            border-color: #dc2626;
            color: #fff;
        }
        .df-btn-danger:hover:not(:disabled) {
            background: #b91c1c;
        }
        .df-summary {
            padding: 9px 18px;
            font-size: 12px;
            opacity: 0.88;
            border-bottom: 1px solid rgba(148, 163, 184, 0.1);
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            flex-shrink: 0;
        }
        .df-body {
            flex: 1;
            min-height: 0;
            overflow-y: auto;
            padding: 14px 18px;
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .df-empty {
            text-align: center;
            padding: 40px 16px;
            opacity: 0.7;
            font-size: 13px;
        }
        .df-more-bar {
            flex-shrink: 0;
            display: flex;
            justify-content: center;
            gap: 8px;
            padding: 8px 0 12px;
        }
        .df-group {
            flex-shrink: 0;
            border: 1px solid rgba(148, 163, 184, 0.2);
            border-radius: 10px;
            overflow: hidden;
            background: rgba(255, 255, 255, 0.02);
        }
        .df-group-head {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 8px 12px;
            background: rgba(148, 163, 184, 0.08);
            font-size: 12px;
        }
        .df-badges {
            display: flex;
            align-items: center;
            gap: 6px;
            flex-wrap: wrap;
        }
        .df-badge {
            display: inline-flex;
            align-items: center;
            padding: 2px 7px;
            border-radius: 999px;
            font-size: 11px;
            background: rgba(148, 163, 184, 0.2);
        }
        .df-badge-keep {
            background: rgba(34, 197, 94, 0.2);
            color: #4ade80;
        }
        .df-badge-user {
            background: rgba(245, 158, 11, 0.22);
            color: #fbbf24;
        }
        .df-badge-exact {
            background: rgba(239, 68, 68, 0.22);
            color: #f87171;
        }
        .df-badge-partial {
            background: rgba(245, 158, 11, 0.22);
            color: #fbbf24;
        }
        .df-badge-diff {
            background: rgba(59, 130, 246, 0.2);
            color: #60a5fa;
        }
        .df-badge-block {
            background: rgba(239, 68, 68, 0.2);
            color: #f87171;
        }
        .df-items {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
            gap: 10px;
            padding: 10px 12px;
        }
        .df-card {
            display: flex;
            flex-direction: column;
            gap: 6px;
            padding: 8px;
            border-radius: 8px;
            border: 1px solid rgba(148, 163, 184, 0.18);
            background: rgba(255, 255, 255, 0.02);
            font-size: 12px;
        }
        .df-card.selected {
            border-color: #ef4444;
            background: rgba(239, 68, 68, 0.08);
        }
        .df-thumb-wrap {
            position: relative;
            width: 100%;
            height: 126px;
            border-radius: 6px;
            overflow: hidden;
            background: rgba(0, 0, 0, 0.25);
            display: flex;
            align-items: center;
            justify-content: center;
        }
        .df-thumb {
            max-width: 100%;
            max-height: 100%;
            object-fit: contain;
        }
        .df-check-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
        }
        .df-check-label {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            cursor: pointer;
            font-weight: 500;
            min-width: 0;
        }
        .df-id {
            word-break: break-all;
            font-size: 11px;
            opacity: 0.78;
        }
        .df-meta {
            font-size: 11px;
            opacity: 0.68;
            line-height: 1.45;
        }
        .df-link {
            color: #60a5fa;
            text-decoration: none;
            font-size: 11px;
            white-space: nowrap;
        }
        .df-link:hover {
            text-decoration: underline;
        }
    `;
    document.head.appendChild(style);
}

async function computeSha256Hex(buffer) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}

function createController() {
    const state = {
        mode: 'smart',
        scope: 'images',
        dir: '',
        includeUsers: false,
        visibleCount: DEFAULT_PAGE_SIZE,
        loading: false,
        verifying: false,
        deleting: false,
        report: null,
        selectedIds: new Set(),
        groupHashes: new Map(),
        statusMessage: '',
    };

    let modal = null;
    let triggerBtn = null;

    function ensureModal() {
        if (modal && document.body.contains(modal)) return modal;
        modal = document.createElement('div');
        modal.id = MODAL_ID;
        modal.innerHTML = `
            <div class="df-panel" role="dialog" aria-modal="true" aria-label="重复图片筛选">
                <div class="df-header">
                    <div class="df-title">重复图片筛选</div>
                    <button type="button" class="df-close" data-action="close" aria-label="关闭">&times;</button>
                </div>
                <div class="df-controls">
                    <select class="df-select" data-field="mode" title="匹配方式">
                        <option value="smart">智能（大小 + 尺寸）</option>
                        <option value="name">按文件名</option>
                        <option value="size">按文件大小</option>
                    </select>
                    <select class="df-select" data-field="scope" title="文件范围">
                        <option value="images">仅图片</option>
                        <option value="all">全部文件</option>
                    </select>
                    <input class="df-input" data-field="dir" type="text" placeholder="目录过滤（可留空）" />
                    <label class="df-toggle" data-role="users-toggle" title="默认排除 users/ 和 user/ 目录，仅在需要时开启">
                        <input type="checkbox" data-field="includeUsers" />
                        <span>包含 users/</span>
                    </label>
                    <button type="button" class="df-btn df-btn-primary" data-action="scan">重新筛选</button>
                    <button type="button" class="df-btn" data-action="verify">SHA-256 核验</button>
                    <button type="button" class="df-btn" data-action="select-exact">仅选完全相同项</button>
                    <button type="button" class="df-btn" data-action="select-extra">勾选多余项</button>
                    <button type="button" class="df-btn" data-action="clear-select">清空</button>
                    <button type="button" class="df-btn df-btn-danger" data-action="delete" disabled>删除选中 (0)</button>
                </div>
                <div class="df-summary" data-role="summary">点击「重新筛选」开始查找重复图片（默认排除 users/ 目录）</div>
                <div class="df-body" data-role="body"></div>
            </div>
        `;

        modal.addEventListener('click', (event) => {
            if (event.target === modal) {
                closeModal();
                return;
            }
            const actionEl = event.target.closest('[data-action]');
            if (!actionEl) return;
            const action = actionEl.dataset.action;
            if (action === 'close') closeModal();
            else if (action === 'scan') void runScan();
            else if (action === 'verify') void runHashVerify();
            else if (action === 'verify-group') void verifySingleGroup(actionEl.dataset.groupKey);
            else if (action === 'select-exact') selectExtra(true);
            else if (action === 'select-extra') selectExtra(false);
            else if (action === 'clear-select') clearSelection();
            else if (action === 'delete') void deleteSelected();
            else if (action === 'show-more') {
                state.visibleCount += DEFAULT_PAGE_SIZE;
                render();
            } else if (action === 'show-all') {
                state.visibleCount = state.report ? state.report.groups.length : DEFAULT_PAGE_SIZE;
                render();
            }
        });

        modal.addEventListener('change', (event) => {
            const target = event.target;
            if (target.dataset.field === 'mode') {
                state.mode = target.value;
            } else if (target.dataset.field === 'scope') {
                state.scope = target.value;
            } else if (target.dataset.field === 'includeUsers') {
                state.includeUsers = Boolean(target.checked);
                const toggleLabel = modal.querySelector('[data-role="users-toggle"]');
                if (toggleLabel) toggleLabel.classList.toggle('active', state.includeUsers);
                void runScan();
            } else if (target.dataset.fileId) {
                const fileId = target.dataset.fileId;
                if (target.checked) {
                    if (!state.includeUsers && isUserFolderPath(fileId)) {
                        target.checked = false;
                        state.statusMessage = '已拦截勾选 users/ 目录文件（如需操作请先勾选「包含 users/」）';
                        renderSummary();
                        return;
                    }
                    state.selectedIds.add(fileId);
                } else {
                    state.selectedIds.delete(fileId);
                }
                renderSelectionState();
            }
        });

        modal.addEventListener('input', (event) => {
            if (event.target.dataset.field === 'dir') {
                state.dir = event.target.value;
            }
        });

        document.body.appendChild(modal);
        return modal;
    }

    function renderSelectionState() {
        if (!modal) return;
        const delBtn = modal.querySelector('[data-action="delete"]');
        const count = state.selectedIds.size;
        if (delBtn) {
            delBtn.disabled = count === 0 || state.deleting || state.loading;
            delBtn.textContent = state.deleting ? '正在删除...' : `删除选中 (${count})`;
        }
        modal.querySelectorAll('.df-card[data-card-id]').forEach((card) => {
            const checked = state.selectedIds.has(card.dataset.cardId);
            card.classList.toggle('selected', checked);
            const checkbox = card.querySelector('input[type="checkbox"][data-file-id]');
            if (checkbox && checkbox.checked !== checked) {
                checkbox.checked = checked;
            }
        });
    }

    function renderSummary() {
        if (!modal || !state.report) return;
        const summaryEl = modal.querySelector('[data-role="summary"]');
        if (!summaryEl) return;
        const r = state.report;
        const excludedText = r.excludedUserFiles > 0 && !r.includeUsers
            ? ` · 已排除 users/ 目录 <b>${r.excludedUserFiles}</b> 个文件`
            : r.includeUsers
                ? ' · <span style="color:#fbbf24">当前包含 users/ 目录</span>'
                : '';
        const extraNote = state.statusMessage ? ` · ${escapeHtml(state.statusMessage)}` : '';
        summaryEl.innerHTML = `
            <span>扫描 ${r.scannedFiles ?? r.totalFiles} 个文件（图片 ${r.imageFiles}） · 发现 <b>${r.duplicateGroupCount}</b> 组重复（共 <b>${r.duplicateFileCount}</b> 个文件） · 约可释放 <b>${formatBytes(r.reclaimableBytes)}</b>${excludedText}${extraNote}</span>
        `;
    }

    function renderGroupHashBadge(groupKey, hashResult) {
        if (!modal || !hashResult) return;
        const groupEls = modal.querySelectorAll('.df-group[data-group-key]');
        for (const groupEl of groupEls) {
            if (groupEl.dataset.groupKey !== groupKey) continue;
            const slot = groupEl.querySelector('[data-role="hash-badge"]');
            if (!slot) break;
            const cls = hashResult.status === 'exact'
                ? 'df-badge-exact'
                : hashResult.status === 'partial'
                    ? 'df-badge-partial'
                    : 'df-badge-diff';
            slot.innerHTML = `<span class="df-badge ${cls}">${escapeHtml(hashResult.text)}</span>`;
            break;
        }
    }

    function render() {
        if (!modal) return;
        const summaryEl = modal.querySelector('[data-role="summary"]');
        const bodyEl = modal.querySelector('[data-role="body"]');
        const scanBtn = modal.querySelector('[data-action="scan"]');
        const verifyBtn = modal.querySelector('[data-action="verify"]');
        const exactBtn = modal.querySelector('[data-action="select-exact"]');
        const extraBtn = modal.querySelector('[data-action="select-extra"]');
        const includeCheckbox = modal.querySelector('input[data-field="includeUsers"]');
        const toggleLabel = modal.querySelector('[data-role="users-toggle"]');

        if (includeCheckbox) includeCheckbox.checked = state.includeUsers;
        if (toggleLabel) toggleLabel.classList.toggle('active', state.includeUsers);

        const hasGroups = Boolean(state.report && state.report.groups.length > 0);
        if (scanBtn) scanBtn.disabled = state.loading || state.deleting;
        if (verifyBtn) verifyBtn.disabled = state.loading || state.verifying || state.deleting || !hasGroups;
        if (exactBtn) exactBtn.disabled = state.loading || state.deleting || !hasGroups;
        if (extraBtn) extraBtn.disabled = state.loading || state.deleting || !hasGroups;

        if (state.loading) {
            summaryEl.textContent = '正在扫描索引中的重复图片...';
            bodyEl.innerHTML = '<div class="df-empty">正在读取文件索引，请稍候...</div>';
            renderSelectionState();
            return;
        }

        if (!state.report) {
            summaryEl.textContent = state.statusMessage || '点击「重新筛选」开始查找重复图片（默认排除 users/ 目录）';
            bodyEl.innerHTML = '<div class="df-empty">暂无结果</div>';
            renderSelectionState();
            return;
        }

        renderSummary();
        const r = state.report;

        if (r.groups.length === 0) {
            bodyEl.innerHTML = '<div class="df-empty">未发现重复图片</div>';
            renderSelectionState();
            return;
        }

        const visibleGroups = r.groups.slice(0, state.visibleCount);
        const groupsHtml = visibleGroups.map((group) => {
            const hashResult = state.groupHashes.get(group.key);
            const hashBadge = hashResult
                ? `<span class="df-badge ${hashResult.status === 'exact' ? 'df-badge-exact' : hashResult.status === 'partial' ? 'df-badge-partial' : 'df-badge-diff'}">${escapeHtml(hashResult.text)}</span>`
                : '';
            const cardsHtml = group.files.map((file) => {
                const isKeep = file.id === group.keepId;
                const checked = state.selectedIds.has(file.id) ? 'checked' : '';
                const dims = file.width && file.height ? `${file.width}×${file.height}` : '尺寸未知';
                const sizeLabel = file.sizeBytes ? formatBytes(file.sizeBytes) : (file.sizeText ? `${file.sizeText} MB` : '大小未知');
                const blockBadge = file.listType === 'Block' ? '<span class="df-badge df-badge-block">黑名单</span>' : '';
                const userBadge = file.isUserFolder ? '<span class="df-badge df-badge-user">users</span>' : '';
                const labelBadge = file.label && file.label !== 'None' ? `<span class="df-badge">${escapeHtml(file.label)}</span>` : '';
                return `
                    <div class="df-card ${checked ? 'selected' : ''}" data-card-id="${escapeHtml(file.id)}">
                        <div class="df-thumb-wrap">
                            <img class="df-thumb" src="${escapeHtml(file.url)}" alt="${escapeHtml(file.fileName)}" loading="lazy" />
                        </div>
                        <div class="df-check-row">
                            <label class="df-check-label">
                                <input type="checkbox" data-file-id="${escapeHtml(file.id)}" ${checked} />
                                <span>${isKeep ? '保留' : '删除'}</span>
                            </label>
                            <div class="df-badges">
                                ${isKeep ? '<span class="df-badge df-badge-keep">建议保留</span>' : ''}
                                ${userBadge}
                                ${blockBadge}
                                ${labelBadge}
                                <a class="df-link" href="${escapeHtml(file.url)}" target="_blank" rel="noopener">打开</a>
                            </div>
                        </div>
                        <div class="df-id">${escapeHtml(file.id)}</div>
                        <div class="df-meta">${escapeHtml(sizeLabel)} · ${escapeHtml(dims)} · ${escapeHtml(file.channel || '未知渠道')}<br/>${escapeHtml(formatTimestamp(file.timeStamp))}</div>
                    </div>
                `;
            }).join('');

            return `
                <div class="df-group" data-group-key="${escapeHtml(group.key)}">
                    <div class="df-group-head">
                        <div class="df-badges">
                            <span class="df-badge">${escapeHtml(reasonText(group.reason))}</span>
                            <span class="df-badge">${group.count} 个文件</span>
                            <span data-role="hash-badge">${hashBadge}</span>
                        </div>
                        <div class="df-badges">
                            <span>约可释放 ${formatBytes(group.reclaimableBytes)}</span>
                            <button type="button" class="df-btn df-btn-sm" data-action="verify-group" data-group-key="${escapeHtml(group.key)}">核验此组</button>
                        </div>
                    </div>
                    <div class="df-items">${cardsHtml}</div>
                </div>
            `;
        }).join('');

        const remaining = r.groups.length - visibleGroups.length;
        const moreBarHtml = remaining > 0
            ? `<div class="df-more-bar">
                <button type="button" class="df-btn" data-action="show-more">显示更多（剩余 ${remaining} 组）</button>
                <button type="button" class="df-btn" data-action="show-all">显示全部 (${r.groups.length})</button>
               </div>`
            : '';

        bodyEl.innerHTML = groupsHtml + moreBarHtml;
        renderSelectionState();
    }

    async function runScan() {
        state.loading = true;
        state.statusMessage = '';
        state.selectedIds.clear();
        state.groupHashes.clear();
        state.visibleCount = DEFAULT_PAGE_SIZE;
        render();

        try {
            const url = buildDuplicatesApiUrl({
                mode: state.mode,
                scope: state.scope,
                dir: state.dir,
                includeUsers: state.includeUsers,
            });
            const res = await fetch(url, { credentials: 'same-origin' });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
            }
            const data = await res.json();
            state.report = data;
            // 若后端因 dir 显式指向 users/ 而自动开启，则同步复选框
            if (typeof data.includeUsers === 'boolean') {
                state.includeUsers = data.includeUsers;
            }
        } catch (error) {
            state.report = null;
            state.statusMessage = `筛选失败：${error.message}`;
        } finally {
            state.loading = false;
            render();
        }
    }

    async function verifySingleGroup(groupKey) {
        if (!state.report || !groupKey) return;
        const group = state.report.groups.find((g) => g.key === groupKey);
        if (!group) return;
        const hashMap = new Map();
        await Promise.all(group.files.map(async (file) => {
            try {
                const res = await fetch(file.url, { credentials: 'same-origin' });
                if (!res.ok) return;
                const buf = await res.arrayBuffer();
                hashMap.set(file.id, await computeSha256Hex(buf));
            } catch {
                // 单张读取失败不影响其余图片核验
            }
        }));
        const hashResult = classifyHashResults(group.files, hashMap);
        state.groupHashes.set(group.key, hashResult);
        renderGroupHashBadge(group.key, hashResult);
    }

    async function runHashVerify() {
        if (!state.report || !state.report.groups.length || state.verifying) return;
        state.verifying = true;
        const verifyBtn = modal?.querySelector('[data-action="verify"]');
        if (verifyBtn) verifyBtn.disabled = true;

        let doneGroups = 0;
        const totalGroups = state.report.groups.length;
        state.statusMessage = `正在核验 SHA-256 (0/${totalGroups})...`;
        renderSummary();

        try {
            for (const group of state.report.groups) {
                await verifySingleGroup(group.key);
                doneGroups += 1;
                state.statusMessage = `正在核验 SHA-256 (${doneGroups}/${totalGroups})...`;
                renderSummary();
            }
            state.statusMessage = 'SHA-256 核验完成（可点击「仅选完全相同项」）';
        } finally {
            state.verifying = false;
            if (verifyBtn) verifyBtn.disabled = false;
            renderSummary();
        }
    }

    function selectExtra(onlyExactVerified) {
        if (!state.report) return;
        state.selectedIds = selectExtraFileIds(state.report.groups, {
            includeUsers: state.includeUsers,
            onlyExactVerified,
            groupHashes: state.groupHashes,
        });
        if (onlyExactVerified && state.selectedIds.size === 0) {
            state.statusMessage = '暂无已核验为「SHA-256 完全相同」的多余项，请先点击「SHA-256 核验」或「核验此组」';
            renderSummary();
        }
        renderSelectionState();
    }

    function clearSelection() {
        state.selectedIds.clear();
        renderSelectionState();
    }

    async function deleteSelected() {
        const rawIds = Array.from(state.selectedIds);
        if (rawIds.length === 0 || state.deleting) return;

        const { allowed, blocked } = filterDeletableIds(rawIds, state.includeUsers);
        if (blocked.length > 0) {
            state.statusMessage = `已自动跳过 ${blocked.length} 个 users/ 目录文件`;
        }
        if (allowed.length === 0) {
            renderSummary();
            return;
        }

        const preview = allowed.slice(0, 5).join('\n');
        const extra = allowed.length > 5 ? `\n...等共 ${allowed.length} 个文件` : '';
        const userWarn = state.includeUsers && allowed.some((id) => isUserFolderPath(id))
            ? '\n\n⚠️ 注意：勾选列表中包含 users/ 目录下的用户文件！'
            : '';
        if (!window.confirm(`确定删除以下文件吗？此操作不可恢复：\n\n${preview}${extra}${userWarn}`)) {
            return;
        }

        state.deleting = true;
        let successCount = 0;
        let missingCount = 0;
        let failCount = 0;
        const BATCH_SIZE = 100;
        renderSelectionState();

        try {
            for (let i = 0; i < allowed.length; i += BATCH_SIZE) {
                const chunk = allowed.slice(i, i + BATCH_SIZE);
                state.statusMessage = `正在删除 (${Math.min(i + chunk.length, allowed.length)}/${allowed.length})...`;
                renderSummary();
                try {
                    const res = await fetch('/api/manage/delete/batch', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ fileIds: chunk }),
                    });
                    const data = await res.json().catch(() => null);
                    if (res.ok && data) {
                        successCount += Array.isArray(data.deleted) ? data.deleted.length : chunk.length;
                        missingCount += Array.isArray(data.missing) ? data.missing.length : 0;
                        failCount += Array.isArray(data.failed) ? data.failed.length : 0;
                    } else {
                        failCount += chunk.length;
                    }
                } catch {
                    failCount += chunk.length;
                }
            }
        } finally {
            state.deleting = false;
            state.selectedIds.clear();
            const parts = [`已处理 ${successCount} 个`];
            if (missingCount > 0) parts.push(`清理失效索引 ${missingCount} 个`);
            if (failCount > 0) parts.push(`失败 ${failCount} 个`);
            if (blocked.length > 0) parts.push(`跳过 users/ ${blocked.length} 个`);
            state.statusMessage = parts.join('，');
            await runScan();
        }
    }

    function openModal() {
        injectStyles();
        ensureModal();
        modal.classList.add('open');
        if (!state.report && !state.loading) {
            void runScan();
        }
    }

    function closeModal() {
        if (modal) modal.classList.remove('open');
    }

    function syncTriggerVisibility() {
        const shouldShow = isDashboardPath(window.location.pathname);
        if (shouldShow) {
            injectStyles();
            if (!triggerBtn || !document.body.contains(triggerBtn)) {
                triggerBtn = document.createElement('button');
                triggerBtn.id = TRIGGER_ID;
                triggerBtn.type = 'button';
                triggerBtn.textContent = '重复图片筛选';
                triggerBtn.addEventListener('click', openModal);
                document.body.appendChild(triggerBtn);
            }
        } else {
            if (triggerBtn && triggerBtn.parentNode) {
                triggerBtn.parentNode.removeChild(triggerBtn);
            }
            triggerBtn = null;
            closeModal();
        }
    }

    function init() {
        syncTriggerVisibility();
        const origPushState = history.pushState;
        const origReplaceState = history.replaceState;
        history.pushState = function patchedPushState(...args) {
            const ret = origPushState.apply(this, args);
            syncTriggerVisibility();
            return ret;
        };
        history.replaceState = function patchedReplaceState(...args) {
            const ret = origReplaceState.apply(this, args);
            syncTriggerVisibility();
            return ret;
        };
        window.addEventListener('popstate', syncTriggerVisibility);
    }

    return { init };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    createController().init();
}
