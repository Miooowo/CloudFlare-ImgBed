// @ts-check
/**
 * 用户在自己专属目录内移动文件（禁止移动到根目录或其他用户目录）
 * POST /api/user/files/move/<fileId>?dist=...
 */

import { onRequest as manageMoveOnRequest } from '../../../manage/move/[[path]].js';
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
        return jsonResponse({ success: false, error: 'Method not allowed. Use POST.' }, 405);
    }

    const user = context.data?.user;
    if (!user?.homeDir) {
        return jsonResponse({ success: false, error: 'User login required' }, 401);
    }

    const rawParam = Array.isArray(params?.path) ? params.path.join('/') : String(params?.path || '');
    let fileId;
    try {
        fileId = decodeURIComponent(rawParam).split(',').join('/');
    } catch {
        return jsonResponse({ success: false, error: 'Invalid file ID encoding' }, 400);
    }

    const sourceCheck = assertUserOwnsPath(user, fileId);
    if (!sourceCheck.ok) {
        return jsonResponse({ success: false, error: sourceCheck.error }, 403);
    }

    const url = new URL(request.url);
    if (url.searchParams.get('folder') === 'true') {
        return jsonResponse({ success: false, error: 'Folder move is not supported; move individual files instead.' }, 400);
    }
    const rawDist = url.searchParams.get('dist') || '';
    const distCheck = assertUserOwnsPath(user, rawDist);
    if (!distCheck.ok) {
        return jsonResponse({ success: false, error: distCheck.error }, 403);
    }

    url.searchParams.set('dist', distCheck.normalizedPath);
    const delegatedRequest = new Request(url.toString(), {
        method: request.method,
        headers: request.headers,
    });

    return manageMoveOnRequest({
        ...context,
        request: delegatedRequest,
        params: { ...params, path: sourceCheck.normalizedPath },
    });
}
