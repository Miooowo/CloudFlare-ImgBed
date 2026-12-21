// @ts-check
/**
 * 用户修改自己专属目录内文件的元数据
 * PATCH /api/user/files/metadata/<fileId>
 */

import { onRequest as manageMetadataOnRequest } from '../../../manage/metadata/[[path]].js';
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

    if (request.method !== 'PATCH') {
        return jsonResponse({ success: false, message: 'Method not allowed. Use PATCH.' }, 405);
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

    const check = assertUserOwnsPath(user, fileId);
    if (!check.ok) {
        return jsonResponse({ success: false, message: check.error }, 403);
    }

    return manageMetadataOnRequest({
        ...context,
        params: { ...params, path: check.normalizedPath },
    });
}
