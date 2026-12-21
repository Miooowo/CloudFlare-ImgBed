// @ts-check
/**
 * 用户批量删除自己专属目录内的文件
 * POST /api/user/files/delete-batch
 */

import { batchRemoveFilesFromIndex } from '../../../utils/indexManager.js';
import { mapConcurrent, normalizeBatchFileIds } from '../../../utils/deleteBatch.js';
import { deleteFile } from '../../manage/delete/[[path]].js';
import { assertUserOwnsPath } from '../../../utils/auth/userSpace.js';

const MAX_BATCH_SIZE = 200;
const DELETE_CONCURRENCY = 10;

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
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function onRequest(context) {
    if (context.request.method !== 'POST') {
        return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
    }

    const user = context.data?.user;
    if (!user?.homeDir) {
        return jsonResponse({ success: false, error: 'User login required' }, 401);
    }

    let payload;
    try {
        payload = await context.request.json();
    } catch {
        return jsonResponse({ success: false, error: 'Invalid JSON body' }, 400);
    }

    let rawIds;
    try {
        rawIds = normalizeBatchFileIds(payload?.fileIds, MAX_BATCH_SIZE);
    } catch (err) {
        return jsonResponse({ success: false, error: err?.message || 'Invalid fileIds' }, 400);
    }

    if (rawIds.length === 0) {
        return jsonResponse({ success: false, error: 'fileIds is required' }, 400);
    }

    // 任一文件越界则在执行任何删除前整批拒绝
    const checkedIds = [];
    for (const id of rawIds) {
        const check = assertUserOwnsPath(user, id);
        if (!check.ok) {
            return jsonResponse({ success: false, error: check.error, fileId: id }, 403);
        }
        checkedIds.push(check.normalizedPath);
    }

    const url = new URL(context.request.url);
    const results = await mapConcurrent(checkedIds, DELETE_CONCURRENCY, async (fileId) => {
        try {
            const cdnUrl = `${url.origin}/file/${fileId.split('/').map(encodeURIComponent).join('/')}`;
            const result = await deleteFile(context.env, fileId, cdnUrl, url);
            const success = !!(result && result.deleted);
            return { fileId, success, existed: !!(result && result.existed), error: success ? '' : 'Delete file failed' };
        } catch (err) {
            return { fileId, success: false, existed: false, error: String(err?.message || err) };
        }
    });

    const deleted = results.filter(item => item.success).map(item => item.fileId);
    const missing = results.filter(item => item.success && !item.existed).map(item => item.fileId);
    const failed = results.filter(item => !item.success).map(({ fileId, error }) => ({ fileId, error }));

    if (deleted.length > 0) {
        context.waitUntil(batchRemoveFilesFromIndex(context, deleted));
    }

    return jsonResponse({
        success: failed.length === 0,
        deleted,
        missing,
        failed,
        details: results,
    });
}
