/**
 * POST /api/manage/dedup/delete
 * 查重页面使用的删除接口：批量里只要有一个用户文件就整批拒绝，不删除任何文件。
 * 管理员要删除用户文件，请在后台文件管理中操作。
 */
import { getDatabase } from '../../../utils/databaseAdapter.js';
import { normalizeBatchFileIds } from '../../../utils/deleteBatch.js';
import { onRequest as batchDelete } from '../delete/batch.js';
import { isUserFolderPath } from './duplicates.js';

const MAX_BATCH_SIZE = 500;

function jsonResponse(payload, status) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}

export async function onRequest(context) {
    if (context.request.method !== 'POST') {
        return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
    }

    let fileIds;
    try {
        const payload = await context.request.json();
        fileIds = normalizeBatchFileIds(payload?.fileIds, MAX_BATCH_SIZE);
    } catch (error) {
        return jsonResponse({ success: false, error: error.message }, 400);
    }

    const db = getDatabase(context.env);
    const blocked = [];
    for (const fileId of fileIds) {
        const record = await db.getWithMetadata(fileId);
        if (isUserFolderPath(fileId) || isUserFolderPath(record?.metadata?.Directory)) {
            blocked.push(fileId);
        }
    }
    if (blocked.length > 0) {
        return jsonResponse({ success: false, error: '查重不能删除用户文件', blocked }, 403);
    }

    return batchDelete({
        ...context,
        request: new Request(context.request.url, {
            method: 'POST',
            headers: context.request.headers,
            body: JSON.stringify({ fileIds }),
        }),
    });
}
