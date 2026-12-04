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

export const PACKAGE_LIMIT_ERROR = 'Package size exceeded the configured limit of 50 MB';

export function isPackageLimitError(body) {
    return String(body || '').includes(PACKAGE_LIMIT_ERROR);
}

export function isBrowseRoot(pathname) {
    const path = String(pathname || '').replace(/\/+$/, '');
    return path === '/browse';
}

export function isHomePath(pathname) {
    const path = String(pathname || '').replace(/\/+$/, '');
    return path === '' || path === '/';
}

export function isLibraryPath(pathname) {
    const path = String(pathname || '').replace(/\/+$/, '');
    return path === '/library';
}

// 根目录不公开时，用允许目录生成可以点进去的浏览链接。空名单或 * 表示整个图库仍公开。
export function publicFolders(allowedDirs) {
    if (!Array.isArray(allowedDirs)) return [];
    const raw = allowedDirs;
    const openAll = raw.length === 0 || raw.some(item => {
        const dir = String(item || '').trim().replace(/^\/+|\/+$/g, '');
        return dir === '' || dir === '*';
    });
    if (openAll) return [{ name: '全部图片', path: '', href: '/browse/' }];
    const seen = new Set();
    const folders = [];
    for (const item of raw) {
        const dir = String(item || '').trim().replace(/^\/+|\/+$/g, '');
        if (!dir || seen.has(dir)) continue;
        seen.add(dir);
        const href = '/browse/' + dir.split('/').filter(Boolean).map(encodeURIComponent).join('/');
        folders.push({ name: dir, path: dir, href });
    }
    return folders;
}

export async function loadRandomImage(fetchImpl, attempts = 6) {
    let lastError = '没有抽到图片';
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        const listed = await fetchImpl('/random');
        const listedType = String(listed.headers.get('content-type') || '').toLowerCase();
        const listedText = listedType.includes('json') ? '' : await listed.text();
        if (isPackageLimitError(listedText)) continue;
        let data = null;
        if (listedType.includes('json')) {
            data = await listed.json();
        } else if (listedText) {
            try {
                data = JSON.parse(listedText);
            } catch {
                data = null;
            }
        }
        if (!listed.ok) {
            const message = (data && data.error) || listedText.slice(0, 180) || '随机图不可用';
            throw new Error(message === 'Random is disabled' ? '随机图没有打开' : message);
        }
        if (!data || !data.url) throw new Error('没有可随机的图片');
        const file = await fetchImpl(data.url);
        const fileType = String(file.headers.get('content-type') || '').toLowerCase();
        if (!fileType.startsWith('image/')) {
            const text = await file.text();
            if (isPackageLimitError(text)) continue;
            lastError = '这张图打不开';
            continue;
        }
        return { url: data.url, blob: await file.blob() };
    }
    throw new Error(lastError);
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
#home-browse-link{position:fixed;z-index:40;display:flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:12px;border:1px solid rgb(52,52,58);background:rgba(30,30,30,.5);color:#d4d4d8;text-decoration:none}
#home-browse-link svg{width:18px;height:18px}
html:not(.dark) #home-browse-link{background:rgba(255,255,255,.78);color:#3f3f46;border-color:rgba(0,0,0,.12)}
html[data-library="1"] #app{display:none !important}
#library-page{position:fixed;inset:0;z-index:80;overflow:auto;background:#0a0a0a;color:#e8e8e8;padding:28px 32px 48px}
#library-page header{display:flex;align-items:center;justify-content:space-between;gap:16px;max-width:980px;margin:0 auto 28px}
#library-page .library-home{color:#f5f5f5;text-decoration:none;font-size:18px;font-weight:650}
#library-page h1{max-width:980px;margin:0 auto 18px;font-size:15px;font-weight:500;color:#9a9a9a}
.library-grid{max-width:980px;margin:0 auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:16px}
.library-folder{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:132px;padding:18px 12px;border-radius:16px;background:#161616;border:1px solid #2a2a2a;color:#d4d4d4;text-decoration:none}
.library-folder:hover{background:#1c1c1c;border-color:#3f3f3f}
.library-folder svg{width:40px;height:40px;color:#8d8d8d}
.library-folder span{font-size:13px;line-height:1.35;text-align:center;word-break:break-all}
.library-status{max-width:980px;margin:0 auto;color:#9a9a9a;font-size:14px}
html:not(.dark) #library-page{background:#f6f6f6;color:#1d2129}
html:not(.dark) #library-page .library-home{color:#1d2129}
html:not(.dark) .library-folder{background:#fff;border-color:#e6e6e6;color:#333}
html:not(.dark) .library-folder svg{color:#666}
#browse-random-layer[hidden]{display:none !important}
#browse-random-layer{position:fixed;inset:0;z-index:1400;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:rgba(0,0,0,.82);padding:24px}
#browse-random-layer img{max-width:min(92vw,1200px);max-height:72vh;width:auto;height:auto;image-rendering:auto}
#browse-random-layer .browse-random-name{max-width:80vw;color:#fff;font-size:14px;line-height:1.4;text-align:center;word-break:break-all}
#browse-random-layer .browse-random-actions{display:flex;gap:8px}
#browse-random-layer .browse-random-status{color:#ddd;font-size:14px}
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

function searchClearLeft(headerRight) {
    const search = headerRight.querySelector('.search-box');
    if (!search) return headerRight.getBoundingClientRect().left;
    const rect = search.getBoundingClientRect();
    if (!search.classList.contains('expanded')) return rect.left;
    const target = window.matchMedia('(max-width: 768px)').matches ? 150 : 180;
    return Math.min(rect.left, rect.right - target);
}

function placeControls() {
    const bar = document.getElementById('browse-view-controls');
    const headerRight = document.querySelector('.public-browse .header-right');
    const gallery = document.querySelector('.public-browse .gallery-container');
    if (!bar || !headerRight) return;
    const search = headerRight.querySelector('.search-box');
    if (search && search.dataset.browseWatch !== '1') {
        search.dataset.browseWatch = '1';
        search.addEventListener('transitionend', event => {
            if (event.propertyName === 'width') placeControls();
        });
    }
    bar.style.width = 'fit-content';
    bar.style.justifyContent = '';
    const right = headerRight.getBoundingClientRect();
    const crumb = document.querySelector('.public-browse .breadcrumb')?.getBoundingClientRect();
    const width = bar.offsetWidth || 132;
    const anchorLeft = searchClearLeft(headerRight);
    const left = anchorLeft + window.scrollX - width - 8;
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

const HOME_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5" fill="currentColor" stroke="none"></circle><path d="M21 15l-5-5L5 21"></path></svg>';

function mountHomeLink() {
    if (!isHomePath(location.pathname)) {
        document.getElementById('home-browse-link')?.remove();
        return;
    }
    const anchor = document.querySelector('.upload-folder-container');
    if (!anchor) return;
    let link = document.getElementById('home-browse-link');
    if (!link) {
        link = document.createElement('a');
        link.id = 'home-browse-link';
        link.title = '浏览公开文件夹';
        link.setAttribute('aria-label', '浏览公开文件夹');
        link.innerHTML = HOME_ICON;
        document.body.appendChild(link);
    }
    link.href = '/library/';
    const box = anchor.getBoundingClientRect();
    const size = 40;
    let left = box.left - size - 8;
    let top = box.top;
    if (left < 8) {
        left = 12;
        top = box.bottom + 8;
    }
    link.style.left = `${left}px`;
    link.style.top = `${top}px`;
}

let randomToken = 0;

function randomLayer() {
    let layer = document.getElementById('browse-random-layer');
    if (layer) return layer;
    layer = document.createElement('div');
    layer.id = 'browse-random-layer';
    layer.hidden = true;
    layer.innerHTML = '<div class="browse-random-status"></div><img alt=""><div class="browse-random-name"></div><div class="browse-random-actions"></div>';
    const actions = layer.querySelector('.browse-random-actions');
    actions.append(
        makeToggle('换一张', '再随机一张', false, () => { drawRandom(); }),
        makeToggle('关闭', '关闭随机图片', false, () => { closeRandom(); })
    );
    layer.addEventListener('click', event => {
        if (event.target === layer) closeRandom();
    });
    document.body.appendChild(layer);
    return layer;
}

function showRandomState(message, imageUrl, fileName) {
    const layer = randomLayer();
    layer.hidden = false;
    const status = layer.querySelector('.browse-random-status');
    const image = layer.querySelector('img');
    const name = layer.querySelector('.browse-random-name');
    status.textContent = message || '';
    const previous = image.src;
    if (previous && previous.startsWith('blob:') && previous !== imageUrl) URL.revokeObjectURL(previous);
    if (imageUrl) {
        image.hidden = false;
        image.src = imageUrl;
        name.textContent = fileName || browseFileName(imageUrl);
    } else {
        image.hidden = true;
        image.removeAttribute('src');
        name.textContent = '';
    }
}

function closeRandom() {
    randomToken += 1;
    const layer = document.getElementById('browse-random-layer');
    if (!layer) return;
    const image = layer.querySelector('img');
    const src = image && image.src;
    if (src && src.startsWith('blob:')) URL.revokeObjectURL(src);
    layer.hidden = true;
}

async function drawRandom() {
    const token = ++randomToken;
    showRandomState('正在抽取');
    try {
        const result = await loadRandomImage(window.fetch.bind(window));
        if (token !== randomToken) return;
        const objectUrl = URL.createObjectURL(result.blob);
        const fileName = browseFileName(result.url);
        showRandomState('', objectUrl, fileName);
        const image = randomLayer().querySelector('img');
        image.alt = fileName;
        tuneImage(image);
    } catch (error) {
        if (token !== randomToken) return;
        showRandomState((error && error.message) || '没有抽到图片');
    }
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
    const bar = document.getElementById('browse-view-controls');
    let randomButton = document.getElementById('browse-random-button');
    if (isBrowseRoot(location.pathname)) {
        if (!randomButton && bar) {
            randomButton = makeToggle('随机', '从全站随机看一张图片', false, () => { drawRandom(); });
            randomButton.id = 'browse-random-button';
            bar.appendChild(randomButton);
        }
    } else if (randomButton) {
        randomButton.remove();
        closeRandom();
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

function pointLogoHome() {
    const logo = document.querySelector('.public-browse a.logo');
    if (!logo || logo.getAttribute('href') === 'https://cycasimg.xyz/') return;
    logo.href = 'https://cycasimg.xyz/';
    logo.target = '_self';
    logo.removeAttribute('rel');
}

function refresh() {
    mountHomeLink();
    if (!onBrowse()) return;
    pointLogoHome();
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
    document.getElementById('browse-view-controls')?.remove();
    closeRandom();
    const root = document.documentElement;
    root.removeAttribute('data-browse-names');
    root.removeAttribute('data-browse-size');
    document.querySelectorAll('.image-wrapper img').forEach(img => {
        img.style.imageRendering = '';
    });
}

function start() {
    if (!document.body) return;
    applyPrefs();
    ensureStyle();
    if (!observer) {
        observer = new MutationObserver(schedule);
        observer.observe(document.body, { childList: true, subtree: true });
    }
    schedule();
}

const FOLDER_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-10z"></path></svg>';

function closeLibrary() {
    document.getElementById('library-page')?.remove();
    document.documentElement.removeAttribute('data-library');
}

async function mountLibrary() {
    ensureStyle();
    document.documentElement.dataset.library = '1';
    let page = document.getElementById('library-page');
    if (!page) {
        page = document.createElement('div');
        page.id = 'library-page';
        page.innerHTML = '<header><a class="library-home" href="/">Cycas ImgHub</a></header><h1>公开文件夹</h1><div class="library-grid"></div>';
        const randomButton = makeToggle('随机', '从全站随机看一张图片', false, () => { drawRandom(); });
        randomButton.id = 'library-random-button';
        page.querySelector('header').appendChild(randomButton);
        document.body.appendChild(page);
    }
    const grid = page.querySelector('.library-grid');
    if (grid.dataset.loaded === '1') return;
    grid.dataset.loaded = '1';
    grid.classList.add('library-status');
    grid.textContent = '正在读取公开文件夹';
    try {
        const response = await fetch('/api/public/list?dir=&count=1');
        let data = {};
        try {
            data = await response.json();
        } catch {
            data = {};
        }
        if (!Array.isArray(data.allowedDirs)) throw new Error('missing folders');
        const folders = publicFolders(data.allowedDirs);
        grid.classList.remove('library-status');
        grid.replaceChildren();
        if (!folders.length) {
            grid.classList.add('library-status');
            grid.textContent = '还没有公开的文件夹';
            return;
        }
        for (const folder of folders) {
            const link = document.createElement('a');
            link.className = 'library-folder';
            link.href = folder.href;
            link.innerHTML = FOLDER_ICON + '<span></span>';
            link.querySelector('span').textContent = folder.name;
            grid.appendChild(link);
        }
    } catch {
        grid.classList.add('library-status');
        grid.textContent = '公开文件夹没有读到';
        grid.dataset.loaded = '0';
    }
}

function syncRoute() {
    if (isLibraryPath(location.pathname)) {
        stop();
        document.getElementById('home-browse-link')?.remove();
        mountLibrary();
        return;
    }
    closeLibrary();
    if (onBrowse()) start();
    else {
        stop();
        if (isHomePath(location.pathname)) start();
        else document.getElementById('home-browse-link')?.remove();
    }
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
        if (isHomePath(location.pathname)) mountHomeLink();
    });
    window.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeRandom();
    });
    syncRoute();
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
}
