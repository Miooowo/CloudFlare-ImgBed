const NAME_KEY = 'browseShowName';
const SIZE_KEY = 'browseOriginalSize';

export function browseFileName(raw) {
    const clean = String(raw || '').split('?')[0].split('#')[0];
    const base = clean.split('/').filter(Boolean).pop() || '';
    try {
        return decodeURIComponent(base);
    } catch {
        return base;
    }
}

export function readBrowseFlag(value, fallback) {
    if (value === '1') return true;
    if (value === '0') return false;
    return fallback;
}

const STYLE = `
.browse-view-controls{position:absolute;z-index:120;display:flex;align-items:center;gap:6px}
.browse-view-toggle{height:2.5rem;padding:0 10px;border-radius:12px;border:1px solid var(--glass-border,rgba(255,255,255,.14));background:var(--glass-bg,rgba(255,255,255,.06));color:#9a9a9a;font-size:12px;line-height:1;cursor:pointer}
.browse-view-toggle.is-on{color:#fafafa;border-color:rgba(255,255,255,.38)}
html:not(.dark) .browse-view-toggle{color:#666}
html:not(.dark) .browse-view-toggle.is-on{color:#1d2129;border-color:#c8c8c8}
.browse-file-label{display:none;margin-top:6px;padding:0 4px 2px;font-size:12px;line-height:1.35;text-align:center;color:#c8c8c8;word-break:break-all}
.waterfall-item:has(img)>.browse-file-label{display:block}
html:not(.dark) .browse-file-label{color:#333}
html[data-browse-names="0"] .browse-file-label,html[data-browse-names="0"] .browse-preview-name{display:none}
html[data-browse-size="original"] .public-browse .waterfall-column{align-items:center}
html[data-browse-size="original"] .public-browse .waterfall-item:has(img){width:fit-content;max-width:100%}
html[data-browse-names="1"][data-browse-size="original"] .public-browse .waterfall-item:has(img){min-width:96px}
html[data-browse-size="original"] .public-browse .image-wrapper:has(img){width:fit-content;max-width:100%;min-height:0;margin-inline:auto}
html[data-browse-size="original"] .public-browse .image-wrapper img{width:auto;height:auto;max-width:100%}
.browse-preview-name{position:fixed;left:50%;bottom:72px;transform:translateX(-50%);z-index:1011;max-width:80vw;color:#fff;font-size:14px;line-height:1.4;text-align:center;word-break:break-all;text-shadow:0 1px 2px #000;pointer-events:none}
@media (max-width:600px){
  .browse-view-toggle{height:2rem;padding:0 8px;font-size:11px}
}
`;

function readFlag(key, fallback) {
    try {
        return readBrowseFlag(localStorage.getItem(key), fallback);
    } catch {
        return fallback;
    }
}

function writeFlag(key, on) {
    try {
        localStorage.setItem(key, on ? '1' : '0');
    } catch {
        // 隐私模式写不进去时，这次访问仍然按当前开关显示。
    }
}

function showNames() {
    return document.documentElement.dataset.browseNames !== '0';
}

function originalSize() {
    return document.documentElement.dataset.browseSize === 'original';
}

function applyPrefs() {
    const root = document.documentElement;
    root.dataset.browseNames = readFlag(NAME_KEY, true) ? '1' : '0';
    root.dataset.browseSize = readFlag(SIZE_KEY, true) ? 'original' : 'fill';
}

function ensureStyle() {
    if (document.getElementById('browse-view-style')) return;
    const style = document.createElement('style');
    style.id = 'browse-view-style';
    style.textContent = STYLE;
    document.head.appendChild(style);
}

function tuneImage(img) {
    const apply = () => {
        if (!img.naturalWidth) return;
        img.style.imageRendering = img.clientWidth >= img.naturalWidth ? 'pixelated' : 'auto';
    };
    if (img.dataset.browseTuneBound !== '1') {
        img.dataset.browseTuneBound = '1';
        img.addEventListener('load', () => requestAnimationFrame(apply));
    }
    if (img.complete && img.naturalWidth) requestAnimationFrame(apply);
}

function makeToggle(text, title, pressed, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'browse-view-toggle';
    button.textContent = text;
    button.title = title;
    button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    button.classList.toggle('is-on', pressed);
    button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
    });
    return button;
}

function placeControls() {
    const bar = document.getElementById('browse-view-controls');
    const headerRight = document.querySelector('.public-browse .header-right');
    const gallery = document.querySelector('.public-browse .gallery-container');
    if (!bar || !headerRight) return;
    bar.style.width = 'fit-content';
    bar.style.justifyContent = '';
    const right = headerRight.getBoundingClientRect();
    const crumb = document.querySelector('.public-browse .breadcrumb')?.getBoundingClientRect();
    const width = bar.offsetWidth || 132;
    const left = right.left + window.scrollX - width - 8;
    const overlapsCrumb = crumb && left < crumb.right + window.scrollX + 8;
    if (left < 8 || overlapsCrumb) {
        bar.style.top = `${right.bottom + window.scrollY + 8}px`;
        bar.style.left = '12px';
        bar.style.right = '12px';
        bar.style.width = 'auto';
        bar.style.justifyContent = 'flex-end';
        if (gallery) gallery.style.paddingTop = `${(bar.offsetHeight || 32) + 12}px`;
        return;
    }
    if (gallery) gallery.style.paddingTop = '';
    const top = right.top + window.scrollY + Math.max(0, (right.height - bar.offsetHeight) / 2);
    bar.style.top = `${top}px`;
    bar.style.left = `${left}px`;
    bar.style.right = 'auto';
}

function mountControls() {
    if (!document.querySelector('.public-browse .header-right')) return;
    if (!document.getElementById('browse-view-controls')) {
        const bar = document.createElement('div');
        bar.id = 'browse-view-controls';
        bar.className = 'browse-view-controls';
        bar.append(
            makeToggle('名称', '显示文件名', showNames(), () => {
                writeFlag(NAME_KEY, !showNames());
                applyPrefs();
                syncButtons();
            }),
            makeToggle('原尺寸', '按原始像素显示，不把小图拉大', originalSize(), () => {
                writeFlag(SIZE_KEY, !originalSize());
                applyPrefs();
                syncButtons();
                document.querySelectorAll('.public-browse .image-wrapper img').forEach(tuneImage);
            })
        );
        document.body.appendChild(bar);
    }
    syncButtons();
    placeControls();
}

function syncButtons() {
    const bar = document.getElementById('browse-view-controls');
    if (!bar) return;
    const [nameButton, sizeButton] = bar.querySelectorAll('.browse-view-toggle');
    if (nameButton) {
        nameButton.classList.toggle('is-on', showNames());
        nameButton.setAttribute('aria-pressed', showNames() ? 'true' : 'false');
    }
    if (sizeButton) {
        sizeButton.classList.toggle('is-on', originalSize());
        sizeButton.setAttribute('aria-pressed', originalSize() ? 'true' : 'false');
    }
}

let observer = null;
let scheduled = false;

function refresh() {
    if (!onBrowse()) return;
    mountControls();
    document.querySelectorAll('.public-browse .image-wrapper img, .public-browse img.preview-image').forEach(tuneImage);
}

function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
        scheduled = false;
        refresh();
    });
}

function onBrowse() {
    return location.pathname === '/browse' || location.pathname.startsWith('/browse/');
}

function stop() {
    if (observer) {
        observer.disconnect();
        observer = null;
    }
    document.getElementById('browse-view-controls')?.remove();
    const root = document.documentElement;
    root.removeAttribute('data-browse-names');
    root.removeAttribute('data-browse-size');
    document.querySelectorAll('.image-wrapper img').forEach(img => {
        img.style.imageRendering = '';
    });
}

function start() {
    if (observer || !document.body) return;
    applyPrefs();
    ensureStyle();
    observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    schedule();
}

function syncRoute() {
    if (onBrowse()) start();
    else stop();
}

function boot() {
    if (!document.documentElement) return;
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
    window.addEventListener('resize', () => {
        if (onBrowse()) placeControls();
    });
    syncRoute();
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
}
