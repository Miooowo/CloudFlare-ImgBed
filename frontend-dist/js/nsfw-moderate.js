const NSFWJS_CDN_URL = 'https://cdn.jsdelivr.net/npm/nsfwjs@4.2.1/dist/browser/nsfwjs.min.js';
const NSFWJS_MODEL_URL = 'https://cdn.jsdelivr.net/npm/nsfwjs@4.2.1/dist/models/mobilenet_v2/model.min.js';
const NSFWJS_SHARD_URL = 'https://cdn.jsdelivr.net/npm/nsfwjs@4.2.1/dist/models/mobilenet_v2/group1-shard1of1.min.js';
const NSFW_CLASSES = new Set(['Porn', 'Hentai', 'Sexy']);

export function computeNsfwScore(predictions) {
    if (!Array.isArray(predictions)) {
        return 0;
    }
    let score = 0;
    for (const item of predictions) {
        if (!item || !NSFW_CLASSES.has(item.className)) {
            continue;
        }
        const prob = Number(item.probability);
        if (Number.isFinite(prob) && prob > 0) {
            score += prob;
        }
    }
    if (score > 1) return 1;
    if (score < 0) return 0;
    return score;
}

export function scoreToLabel(score) {
    const numericScore = Number(score);
    if (!Number.isFinite(numericScore)) {
        return 'everyone';
    }
    if (numericScore >= 0.9) {
        return 'adult';
    }
    if (numericScore >= 0.7) {
        return 'teen';
    }
    return 'everyone';
}

export function isImageFile(file) {
    if (!file || typeof file.type !== 'string') {
        return false;
    }
    const mime = file.type.toLowerCase();
    return mime.startsWith('image/') && !mime.includes('svg');
}

export function isUploadEndpoint(rawUrl, method, baseHref = 'http://localhost/') {
    if (String(method || 'GET').toUpperCase() !== 'POST') {
        return false;
    }
    let parsed;
    try {
        parsed = new URL(String(rawUrl || ''), baseHref);
    } catch {
        return false;
    }
    if (parsed.pathname !== '/upload') {
        return false;
    }
    const params = parsed.searchParams;
    if (
        params.get('chunked') === 'true'
        || params.get('initChunked') === 'true'
        || params.get('cleanup') === 'true'
        || params.get('merge') === 'true'
    ) {
        return false;
    }
    return true;
}

export function shouldEnableClientModeration(userConfig) {
    return Boolean(userConfig && userConfig.moderate && userConfig.moderate.clientSide);
}

function loadScriptOnce(src, loadedSet) {
    if (loadedSet.has(src)) {
        return loadedSet.get(src);
    }
    const promise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.async = true;
        script.crossOrigin = 'anonymous';
        script.onload = () => resolve();
        script.onerror = () => {
            loadedSet.delete(src);
            reject(new Error(`Failed to load script: ${src}`));
        };
        document.head.appendChild(script);
    });
    loadedSet.set(src, promise);
    return promise;
}

function createToastController() {
    let container = null;
    let timer = null;

    function ensureContainer() {
        if (container && document.body.contains(container)) {
            return container;
        }
        container = document.createElement('div');
        container.id = 'nsfw-moderate-toast';
        container.setAttribute('role', 'status');
        container.setAttribute('aria-live', 'polite');
        container.style.cssText = [
            'position:fixed',
            'right:16px',
            'bottom:16px',
            'z-index:9999',
            'max-width:320px',
            'padding:10px 14px',
            'border-radius:10px',
            'font-size:13px',
            'line-height:1.4',
            'color:#fff',
            'background:rgba(24,24,27,0.9)',
            'box-shadow:0 8px 24px rgba(0,0,0,0.28)',
            'backdrop-filter:blur(8px)',
            'transition:opacity 0.2s ease',
            'pointer-events:none',
        ].join(';');
        document.body.appendChild(container);
        return container;
    }

    return function showToast(message, autoHideMs = 0) {
        if (!document.body) return;
        const el = ensureContainer();
        el.textContent = message;
        el.style.opacity = '1';
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        if (autoHideMs > 0) {
            timer = setTimeout(() => {
                if (container) {
                    container.style.opacity = '0';
                }
            }, autoHideMs);
        }
    };
}

function decodeFileToImage(file) {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            resolve({ img, revoke: () => URL.revokeObjectURL(objectUrl) });
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('Failed to decode image for NSFW check'));
        };
        img.src = objectUrl;
    });
}

function installBrowserModeration() {
    const loadedScripts = new Map();
    const showToast = createToastController();
    let modelPromise = null;

    async function getModel() {
        if (modelPromise) {
            return modelPromise;
        }
        modelPromise = (async () => {
            showToast('正在加载图像审查模型...');
            const tasks = [];
            if (!window.nsfwjs) {
                tasks.push(loadScriptOnce(NSFWJS_CDN_URL, loadedScripts));
            }
            if (!window.model) {
                tasks.push(loadScriptOnce(NSFWJS_MODEL_URL, loadedScripts));
            }
            if (!window.group1_shard1of1) {
                tasks.push(loadScriptOnce(NSFWJS_SHARD_URL, loadedScripts));
            }
            if (tasks.length > 0) {
                await Promise.all(tasks);
            }
            if (!window.nsfwjs || typeof window.nsfwjs.load !== 'function') {
                throw new Error('nsfwjs library did not expose load()');
            }
            return window.nsfwjs.load('MobileNetV2');
        })().catch((error) => {
            modelPromise = null;
            throw error;
        });
        return modelPromise;
    }

    async function classifyImageFile(file) {
        const model = await getModel();
        showToast('正在审查图像...');
        const { img, revoke } = await decodeFileToImage(file);
        try {
            const predictions = await model.classify(img);
            const score = computeNsfwScore(predictions);
            const label = scoreToLabel(score);
            const labelText = label === 'adult'
                ? '成人内容 (adult)'
                : label === 'teen'
                    ? '疑似敏感 (teen)'
                    : '正常 (everyone)';
            showToast(`图像审查完成：${labelText} (${(score * 100).toFixed(1)}%)`, 2800);
            return { label, score };
        } finally {
            revoke();
        }
    }

    function attachModerationToFormData(formData, result) {
        if (!result || !result.label) {
            return;
        }
        formData.set('nsfwLabel', result.label);
        formData.set('nsfwScore', result.score.toFixed(4));
    }

    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    const origAbort = XMLHttpRequest.prototype.abort;

    XMLHttpRequest.prototype.open = function patchedOpen(method, url, ...rest) {
        this.__nsfwUploadMeta = {
            method,
            url,
            aborted: false,
        };
        return origOpen.call(this, method, url, ...rest);
    };

    XMLHttpRequest.prototype.abort = function patchedAbort(...rest) {
        if (this.__nsfwUploadMeta) {
            this.__nsfwUploadMeta.aborted = true;
        }
        return origAbort.apply(this, rest);
    };

    XMLHttpRequest.prototype.send = function patchedSend(body) {
        const meta = this.__nsfwUploadMeta;
        if (
            !meta
            || !(body instanceof FormData)
            || body.has('nsfwLabel')
            || !isUploadEndpoint(meta.url, meta.method, window.location.href)
        ) {
            return origSend.call(this, body);
        }

        const file = body.get('file');
        if (!isImageFile(file)) {
            return origSend.call(this, body);
        }

        classifyImageFile(file)
            .then((result) => {
                attachModerationToFormData(body, result);
            })
            .catch((error) => {
                console.warn('[nsfw-moderate] client check skipped:', error);
                showToast('图像审查跳过（模型加载失败），继续上传', 2500);
            })
            .finally(() => {
                if (!meta.aborted) {
                    origSend.call(this, body);
                }
            });
    };

    if (typeof window.fetch === 'function') {
        const origFetch = window.fetch.bind(window);
        window.fetch = async function patchedFetch(input, init) {
            const url = typeof input === 'string' || input instanceof URL ? input.toString() : input?.url;
            const method = init?.method || (input instanceof Request ? input.method : 'GET');
            const body = init?.body;

            if (
                body instanceof FormData
                && !body.has('nsfwLabel')
                && isUploadEndpoint(url, method, window.location.href)
            ) {
                const file = body.get('file');
                if (isImageFile(file)) {
                    try {
                        const result = await classifyImageFile(file);
                        attachModerationToFormData(body, result);
                    } catch (error) {
                        console.warn('[nsfw-moderate] client check skipped:', error);
                        showToast('图像审查跳过（模型加载失败），继续上传', 2500);
                    }
                }
            }

            return origFetch(input, init);
        };
    }
}

async function bootstrap() {
    try {
        const configPromise = window.__siteEntryBootstrap && window.__siteEntryBootstrap.configReady
            ? window.__siteEntryBootstrap.configReady
            : fetch('/api/userConfig', { credentials: 'same-origin' })
                .then((res) => (res.ok ? res.json() : null))
                .catch(() => null);
        const userConfig = await configPromise;
        if (shouldEnableClientModeration(userConfig)) {
            installBrowserModeration();
        }
    } catch (error) {
        console.warn('[nsfw-moderate] bootstrap failed:', error);
    }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    bootstrap();
}
