// @ts-check
/**
 * 用户专属目录文件列表 API
 * GET /api/user/files
 */

import { readIndex } from '../../utils/indexManager.js';
import { getDatabase } from '../../utils/databaseAdapter.js';
import { createMetadataViewContext, serializeFileRecordForManagement } from '../../utils/metadata/metadataView.js';
import { assertUserOwnsPath, normalizeFolderPath } from '../../utils/auth/userSpace.js';

/**
 * @param {any} payload
 * @param {number} [status=200]
 * @returns {Response}
 */
function jsonResponse(payload, status = 200) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}

/**
 * 解析并严格校验用户请求的目标目录，限制在 user.homeDir 内
 * @param {any} user
 * @param {string} rawDir
 * @returns {{ ok: boolean, dir: string, error?: string }}
 */
function resolveScopedDirectory(user, rawDir) {
    const trimmed = String(rawDir || '').trim();
    if (!trimmed) {
        return { ok: true, dir: user.homeDir };
    }

    const norm = normalizeFolderPath(trimmed);
    if (!norm.ok) {
        return { ok: false, dir: '', error: norm.error || 'Invalid directory' };
    }

    // 既允许传入相对子目录（如 photos），也允许传入完整专属路径（如 users/alice/photos）
    const candidate = norm.path === user.homeDir || norm.path.startsWith(`${user.homeDir}/`)
        ? norm.path
        : (norm.path.startsWith('users/') ? norm.path : `${user.homeDir}/${norm.path}`);

    const check = assertUserOwnsPath(user, candidate);
    if (!check.ok) {
        return { ok: false, dir: '', error: check.error };
    }
    return { ok: true, dir: check.normalizedPath };
}

/**
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function onRequest(context) {
    if (context.request.method !== 'GET') {
        return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    const user = context.data?.user;
    if (!user?.homeDir) {
        return jsonResponse({ error: 'User login required' }, 401);
    }

    const url = new URL(context.request.url);
    const rawDir = url.searchParams.get('dir') || '';
    const scoped = resolveScopedDirectory(user, rawDir);
    if (!scoped.ok) {
        return jsonResponse({ error: scoped.error }, 403);
    }

    const start = parseInt(url.searchParams.get('start') || '0', 10) || 0;
    const count = parseInt(url.searchParams.get('count') || '50', 10) || 50;
    const recursive = url.searchParams.get('recursive') === 'true';
    const rawSearch = url.searchParams.get('search') || '';
    const search = rawSearch ? rawSearch.trim() : '';
    const fileType = url.searchParams.get('fileType') || '';
    const fileTypeArray = fileType ? fileType.split(',').map(t => t.trim()).filter(Boolean) : [];

    const result = await readIndex(context, /** @type {any} */ ({
        start,
        count,
        search,
        directory: `${scoped.dir}/`,
        fileType: fileTypeArray,
        includeSubdirFiles: recursive,
    }));

    if (!result?.success) {
        return jsonResponse({
            files: [],
            directories: [],
            totalCount: 0,
            returnedCount: 0,
            homeDir: user.homeDir,
            currentDir: scoped.dir,
        });
    }

    const db = getDatabase(context.env);
    const viewContext = await createMetadataViewContext(db, context.env);
    const files = await Promise.all(
        (result.files || []).map(file => serializeFileRecordForManagement(db, context.env, file, viewContext))
    );
    const directories = (result.directories || []).filter(dir => assertUserOwnsPath(user, dir).ok);

    return jsonResponse({
        files,
        directories,
        totalCount: result.totalCount || 0,
        returnedCount: result.returnedCount || files.length,
        homeDir: user.homeDir,
        currentDir: scoped.dir,
    });
}
