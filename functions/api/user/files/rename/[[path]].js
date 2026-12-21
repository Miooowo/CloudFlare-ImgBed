// @ts-check
/**
 * 用户重命名自己专属目录内的文件（禁止改名到专属目录外）
 * POST /api/user/files/rename/<fileId>
 */

import { onRequest as manageRenameOnRequest } from '../../../manage/rename/[[path]].js';
import { assertUserOwnsPath } from '../../../../utils/auth/userSpace.js';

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
    const { request, params } = context;

    if (request.method !== 'POST') {
        return jsonResponse({ success: false, message: 'Method not allowed. Use POST.' }, 405);
    }

    const user = context.data?.user;
    if (!user?.homeDir) {
        return jsonResponse({ success: false, message: 'User login required' }, 401);
    }

    const rawParam = Array.isArray(params?.path) ? params.path.join('/') : String(params?.path || '');
    let fileId;
    try {
        fileId = decodeURIComponent(rawParam).split(',').join('/');
    } catch {
        return jsonResponse({ success: false, message: 'Invalid file ID encoding' }, 400);
    }

    const sourceCheck = assertUserOwnsPath(user, fileId);
    if (!sourceCheck.ok) {
        return jsonResponse({ success: false, message: sourceCheck.error }, 403);
    }

    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ success: false, message: 'Invalid request body. Expected JSON.' }, 400);
    }

    if (!body || typeof body.newFileId !== 'string' || !body.newFileId.trim()) {
        return jsonResponse({ success: false, message: 'newFileId is required and must be a non-empty string.' }, 400);
    }

    const targetCheck = assertUserOwnsPath(user, body.newFileId.trim());
    if (!targetCheck.ok) {
        return jsonResponse({ success: false, message: targetCheck.error }, 403);
    }

    const delegatedRequest = new Request(request.url, {
        method: request.method,
        headers: request.headers,
        body: JSON.stringify({ ...body, newFileId: targetCheck.normalizedPath }),
    });

    return manageRenameOnRequest({
        ...context,
        request: delegatedRequest,
        params: { ...params, path: sourceCheck.normalizedPath },
    });
}
