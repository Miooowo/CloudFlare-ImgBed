// @ts-check
/**
 * 用户删除自己专属目录内的单个文件
 * DELETE /api/user/files/<fileId>
 */

import { removeFileFromIndex } from '../../../utils/indexManager.js';
import { deleteFile } from '../../manage/delete/[[path]].js';
import { assertUserOwnsPath } from '../../../utils/auth/userSpace.js';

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
    const { request, env, params, waitUntil } = context;

    if (request.method !== 'DELETE') {
        return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
    }

    const user = context.data?.user;
    if (!user?.homeDir) {
        return jsonResponse({ success: false, error: 'User login required' }, 401);
    }

    const rawParam = Array.isArray(params?.path) ? params.path.join('/') : String(params?.path || '');
    let decoded;
    try {
        decoded = decodeURIComponent(rawParam).split(',').join('/');
    } catch {
        return jsonResponse({ success: false, error: 'Invalid file ID encoding' }, 400);
    }

    const check = assertUserOwnsPath(user, decoded);
    if (!check.ok) {
        return jsonResponse({ success: false, error: check.error }, 403);
    }

    const fileId = check.normalizedPath;
    const url = new URL(request.url);
    const cdnUrl = `${url.origin}/file/${fileId}`;

    const result = await deleteFile(env, fileId, cdnUrl, url);
    if (!result || !result.deleted) {
        return jsonResponse({ success: false, error: 'Delete file failed' }, 500);
    }

    waitUntil(removeFileFromIndex(context, fileId));
    return jsonResponse({
        success: true,
        fileId,
        existed: !!result.existed,
    });
}
