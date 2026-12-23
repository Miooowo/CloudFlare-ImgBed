/**
 * GET /api/manage/dedup/duplicates
 * 基于索引元数据筛选重复图片/文件（兼容 Cloudflare Workers / Pages / Node）。
 * 默认排除 users/ 与 user/ 目录，除非显式传入 includeUsers=true 或 dir 指向该目录。
 * 支持查询参数：
 *   - mode: smart（默认：精确字节大小+尺寸/文件名）| name（按文件名）| size（按文件大小）
 *   - scope: images（默认：仅图片）| all（全部文件）
 *   - dir: 可选，仅在指定目录下筛选（默认全部目录）
 *   - includeUsers: true|false（默认 false，非必要不扫描用户目录）
 */
import { readIndex } from '../../../utils/indexManager.js';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
};

const VALID_MODES = new Set(['smart', 'name', 'size']);
const VALID_SCOPES = new Set(['images', 'all']);
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|tiff?|svg|heic|heif)$/i;
const USER_DIR_PREFIXES = ['users/', 'user/'];

export function normalizeDirectoryParam(rawDir) {
    let dir = String(rawDir || '').trim();
    if (!dir) return '';
    dir = dir.replace(/\.\./g, '_').replace(/\\/g, '/').replace(/\/{2,}/g, '/');
    if (dir.startsWith('/')) dir = dir.substring(1);
    if (dir && !dir.endsWith('/')) dir += '/';
    return dir;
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

export function normalizeFileSizeBytes(meta) {
    const rawBytes = Number(meta?.FileSizeBytes);
    if (Number.isFinite(rawBytes) && rawBytes > 0) {
        return Math.round(rawBytes);
    }
    const rawMB = Number(meta?.FileSize);
    if (Number.isFinite(rawMB) && rawMB > 0) {
        return Math.round(rawMB * 1024 * 1024);
    }
    return 0;
}

export function isImageRecord(file) {
    const meta = file?.metadata || {};
    const mime = String(meta.FileType || '').toLowerCase();
    if (mime.startsWith('image/')) {
        return true;
    }
    const fileName = String(meta.FileName || file?.id || '');
    return IMAGE_EXT_RE.test(fileName);
}

function buildGroupKey(file, mode) {
    const meta = file?.metadata || {};
    const sizeBytes = normalizeFileSizeBytes(meta);
    const sizeText = String(meta.FileSize || '').trim();
    const width = Number(meta.Width) || 0;
    const height = Number(meta.Height) || 0;
    const fileName = String(meta.FileName || String(file?.id || '').split('/').pop() || '')
        .trim()
        .toLowerCase();
    const fileType = String(meta.FileType || '').trim().toLowerCase();

    if (mode === 'name') {
        if (!fileName) return null;
        return { key: `name:${fileName}`, reason: 'name' };
    }

    if (mode === 'size') {
        if (sizeBytes > 0) {
            return { key: `size:${sizeBytes}`, reason: 'size' };
        }
        if (sizeText && sizeText !== '0' && sizeText !== '0.00') {
            return { key: `sizetext:${sizeText}`, reason: 'size' };
        }
        return null;
    }

    // smart 模式：优先使用「精确字节大小 + 图片尺寸 + 类型」，缺少尺寸时退化为「大小 + 文件名」
    if (sizeBytes > 0 && width > 0 && height > 0) {
        return { key: `sd:${sizeBytes}:${width}x${height}:${fileType}`, reason: 'size+dims' };
    }
    if (sizeBytes > 0 && fileName) {
        return { key: `sn:${sizeBytes}:${fileName}`, reason: 'size+name' };
    }
    if (sizeText && sizeText !== '0' && sizeText !== '0.00' && fileName) {
        return { key: `stn:${sizeText}:${fileName}`, reason: 'size+name' };
    }
    if (fileName) {
        return { key: `name:${fileName}`, reason: 'name' };
    }
    return null;
}

function timestampForSort(value) {
    const ts = Number(value);
    return Number.isFinite(ts) && ts > 0 ? ts : Number.MAX_SAFE_INTEGER;
}

function encodeFileIdForUrl(fileId) {
    return String(fileId || '')
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/');
}

function serializeDuplicateFile(file) {
    const meta = file?.metadata || {};
    const id = String(file?.id || '');
    const fileName = String(meta.FileName || id.split('/').pop() || id);
    const directory = String(meta.Directory || (id.includes('/') ? id.slice(0, id.lastIndexOf('/') + 1) : ''));
    const sizeBytes = normalizeFileSizeBytes(meta);
    const rawTs = Number(meta.TimeStamp);
    return {
        id,
        fileName,
        directory,
        sizeBytes,
        sizeText: String(meta.FileSize || ''),
        width: Number(meta.Width) || null,
        height: Number(meta.Height) || null,
        fileType: String(meta.FileType || ''),
        channel: String(meta.Channel || ''),
        listType: String(meta.ListType || 'None'),
        label: String(meta.Label || 'None'),
        timeStamp: Number.isFinite(rawTs) && rawTs > 0 ? rawTs : null,
        isUserFolder: isUserFolderPath(directory) || isUserFolderPath(id),
        url: `/file/${encodeFileIdForUrl(id)}`,
    };
}

export function groupDuplicateFiles(files, options = {}) {
    const mode = VALID_MODES.has(options.mode) ? options.mode : 'smart';
    const scope = VALID_SCOPES.has(options.scope) ? options.scope : 'images';
    const includeUsers = options.includeUsers === true;
    const list = Array.isArray(files) ? files : [];

    let imageFiles = 0;
    let excludedUserFiles = 0;
    const candidates = [];

    for (const file of list) {
        if (!file || !file.id) continue;
        const dir = file?.metadata?.Directory || '';
        const inUserDir = isUserFolderPath(dir) || isUserFolderPath(file.id);
        if (inUserDir && !includeUsers) {
            excludedUserFiles += 1;
            continue;
        }
        const isImg = isImageRecord(file);
        if (isImg) imageFiles += 1;
        if (scope === 'images' && !isImg) continue;
        candidates.push(file);
    }

    const buckets = new Map();
    for (const file of candidates) {
        const descriptor = buildGroupKey(file, mode);
        if (!descriptor) continue;
        let bucket = buckets.get(descriptor.key);
        if (!bucket) {
            bucket = { key: descriptor.key, reason: descriptor.reason, items: [] };
            buckets.set(descriptor.key, bucket);
        }
        bucket.items.push(serializeDuplicateFile(file));
    }

    const groups = [];
    let duplicateFileCount = 0;
    let reclaimableBytes = 0;

    for (const bucket of buckets.values()) {
        if (bucket.items.length < 2) continue;
        bucket.items.sort((a, b) => {
            const diff = timestampForSort(a.timeStamp) - timestampForSort(b.timeStamp);
            return diff !== 0 ? diff : a.id.localeCompare(b.id);
        });
        // 组内默认建议保留上传最早的一张，其余计入可释放空间
        const groupReclaimable = bucket.items
            .slice(1)
            .reduce((sum, item) => sum + (item.sizeBytes || 0), 0);

        duplicateFileCount += bucket.items.length;
        reclaimableBytes += groupReclaimable;

        groups.push({
            key: bucket.key,
            reason: bucket.reason,
            count: bucket.items.length,
            reclaimableBytes: groupReclaimable,
            keepId: bucket.items[0].id,
            files: bucket.items,
        });
    }

    groups.sort((a, b) => {
        if (b.reclaimableBytes !== a.reclaimableBytes) {
            return b.reclaimableBytes - a.reclaimableBytes;
        }
        if (b.count !== a.count) {
            return b.count - a.count;
        }
        return a.key.localeCompare(b.key);
    });

    return {
        totalFiles: list.length,
        scannedFiles: list.length - excludedUserFiles,
        excludedUserFiles,
        includeUsers,
        imageFiles,
        duplicateGroupCount: groups.length,
        duplicateFileCount,
        reclaimableBytes,
        mode,
        scope,
        groups,
    };
}

export async function onRequest(context) {
    const { request } = context;

    if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method !== 'GET') {
        return new Response(JSON.stringify({ error: 'method not allowed, use GET' }), {
            status: 405,
            headers: { 'Content-Type': 'application/json', Allow: 'GET, OPTIONS', ...corsHeaders },
        });
    }

    const url = new URL(request.url);
    const rawMode = String(url.searchParams.get('mode') || 'smart').toLowerCase();
    const rawScope = String(url.searchParams.get('scope') || 'images').toLowerCase();
    const mode = VALID_MODES.has(rawMode) ? rawMode : 'smart';
    const scope = VALID_SCOPES.has(rawScope) ? rawScope : 'images';
    const dir = normalizeDirectoryParam(url.searchParams.get('dir'));
    const rawIncludeUsers = url.searchParams.get('includeUsers');
    // 只有显式传 includeUsers=true 或 dir 自身指向 users/user 目录时才纳入用户目录
    const includeUsers = rawIncludeUsers === 'true' || (rawIncludeUsers !== 'false' && isUserFolderPath(dir));

    try {
        const result = await readIndex(context, {
            directory: dir,
            start: 0,
            count: -1,
            includeSubdirFiles: true,
        });

        if (!result || !result.success) {
            return new Response(JSON.stringify({
                error: 'Failed to read file index',
            }), {
                status: 500,
                headers: { 'Content-Type': 'application/json', ...corsHeaders },
            });
        }

        const report = groupDuplicateFiles(result.files, { mode, scope, includeUsers });
        return new Response(JSON.stringify({
            ...report,
            directory: dir,
            indexLastUpdated: result.indexLastUpdated || Date.now(),
        }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', ...corsHeaders },
        });
    } catch (error) {
        console.error('dedup duplicates error:', error);
        return new Response(JSON.stringify({
            error: 'Internal server error',
            message: error.message,
        }), {
            status: 500,
            headers: { 'Content-Type': 'application/json', ...corsHeaders },
        });
    }
}
