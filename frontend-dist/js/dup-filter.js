const MODAL_ID = 'dup-filter-modal';
const TRIGGER_ID = 'dup-filter-trigger-btn';
const STYLE_ID = 'dup-filter-styles';

export function isDashboardPath(pathname) {
    const clean = String(pathname || '').replace(/\/+$/, '');
    return clean === '/dashboard' || clean.startsWith('/dashboard/');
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

export function buildDuplicatesApiUrl({ mode = 'smart', scope = 'images', dir = '' } = {}) {
    const params = new URLSearchParams();
    params.set('mode', mode);
    params.set('scope', scope);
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

export function selectExtraFileIds(groups) {
    const selected = new Set();
    if (!Array.isArray(groups)) return selected;
    for (const group of groups) {
        if (!group || !Array.isArray(group.files) || group.files.length < 2) continue;
        const keepId = group.keepId || group.files[0].id;
        for (const file of group.files) {
            if (file && file.id && file.id !== keepId) {
                selected.add(file.id);
            }
        }
    }
    return selected;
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
            width: min(1080px, 100%);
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
            opacity: 0.85;
            border-bottom: 1px solid rgba(148, 163, 184, 0.1);
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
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
                    <button type="button" class="df-btn df-btn-primary" data-action="scan">重新筛选</button>
                    <button type="button" class="df-btn" data-action="verify">SHA-256 精确核验</button>
                    <button type="button" class="df-btn" data-action="select-extra">一键勾选多余项</button>
                    <button type="button" class="df-btn" data-action="clear-select">清空勾选</button>
                    <button type="button" class="df-btn df-btn-danger" data-action="delete" disabled>删除选中 (0)</button>
                </div>
                <div class="df-summary" data-role="summary">点击「重新筛选」开始查找重复图片</div>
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
            else if (action === 'select-extra') selectExtra();
            else if (action === 'clear-select') clearSelection();
            else if (action === 'delete') void deleteSelected();
        });

        modal.addEventListener('change', (event) => {
            const target = event.target;
            if (target.dataset.field === 'mode') state.mode = target.value;
            else if (target.dataset.field === 'scope') state.scope = target.value;
            else if (target.dataset.fileId) {
                const fileId = target.dataset.fileId;
                if (target.checked) state.selectedIds.add(fileId);
                else state.selectedIds.delete(fileId);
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
        const extraNote = state.statusMessage ? ` · ${escapeHtml(state.statusMessage)}` : '';
        summaryEl.innerHTML = `
            <span>扫描 ${r.totalFiles} 个文件（图片 ${r.imageFiles}） · 发现 <b>${r.duplicateGroupCount}</b> 组重复（共 <b>${r.duplicateFileCount}</b> 个文件） · 约可释放 <b>${formatBytes(r.reclaimableBytes)}</b>${extraNote}</span>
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
        const extraBtn = modal.querySelector('[data-action="select-extra"]');

        const hasGroups = Boolean(state.report && state.report.groups.length > 0);
        if (scanBtn) scanBtn.disabled = state.loading || state.deleting;
        if (verifyBtn) verifyBtn.disabled = state.loading || state.verifying || state.deleting || !hasGroups;
        if (extraBtn) extraBtn.disabled = state.loading || state.deleting || !hasGroups;

        if (state.loading) {
            summaryEl.textContent = '正在扫描索引中的重复图片...';
            bodyEl.innerHTML = '<div class="df-empty">正在读取文件索引，请稍候...</div>';
            renderSelectionState();
            return;
        }

        if (!state.report) {
            summaryEl.textContent = state.statusMessage || '点击「重新筛选」开始查找重复图片';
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

        bodyEl.innerHTML = r.groups.map((group) => {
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
                        <span>约可释放 ${formatBytes(group.reclaimableBytes)}</span>
                    </div>
                    <div class="df-items">${cardsHtml}</div>
                </div>
            `;
        }).join('');

        renderSelectionState();
    }

    async function runScan() {
        state.loading = true;
        state.statusMessage = '';
        state.selectedIds.clear();
        state.groupHashes.clear();
        render();

        try {
            const url = buildDuplicatesApiUrl({
                mode: state.mode,
                scope: state.scope,
                dir: state.dir,
            });
            const res = await fetch(url, { credentials: 'same-origin' });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
            }
            state.report = await res.json();
        } catch (error) {
            state.report = null;
            state.statusMessage = `筛选失败：${error.message}`;
        } finally {
            state.loading = false;
            render();
        }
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
                doneGroups += 1;
                state.statusMessage = `正在核验 SHA-256 (${doneGroups}/${totalGroups})...`;
                renderGroupHashBadge(group.key, hashResult);
                renderSummary();
            }
            state.statusMessage = 'SHA-256 核验完成';
        } finally {
            state.verifying = false;
            if (verifyBtn) verifyBtn.disabled = false;
            renderSummary();
        }
    }

    function selectExtra() {
        if (!state.report) return;
        state.selectedIds = selectExtraFileIds(state.report.groups);
        renderSelectionState();
    }

    function clearSelection() {
        state.selectedIds.clear();
        renderSelectionState();
    }

    async function deleteSelected() {
        const ids = Array.from(state.selectedIds);
        if (ids.length === 0 || state.deleting) return;
        if (!window.confirm(`确定删除已勾选的 ${ids.length} 个重复文件吗？此操作不可恢复。`)) {
            return;
        }
        state.deleting = true;
        let successCount = 0;
        let failCount = 0;
        renderSelectionState();

        try {
            for (const id of ids) {
                try {
                    const res = await fetch(buildDeleteUrl(id), {
                        method: 'DELETE',
                        credentials: 'same-origin',
                    });
                    if (res.ok) successCount += 1;
                    else failCount += 1;
                } catch {
                    failCount += 1;
                }
            }
        } finally {
            state.deleting = false;
            state.selectedIds.clear();
            state.statusMessage = failCount > 0
                ? `已删除 ${successCount} 个，失败 ${failCount} 个`
                : `已删除 ${successCount} 个重复文件`;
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
