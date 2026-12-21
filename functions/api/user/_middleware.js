// @ts-check
/**
 * 具名用户自助文件管理中间件（/api/user/*）
 * 与管理员 /api/manage/* 物理隔离，仅放行启用中的具名用户会话
 */

import { validateSession } from '../../utils/auth/sessionManager.js';
import { getDatabase } from '../../utils/databaseAdapter.js';
import { normalizeUsername, readUserRegistry } from '../../utils/auth/userSpace.js';

const DEFAULT_USER_CACHE_CONTROL = 'private, no-store, max-age=0';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, PUT, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
};

/**
 * @param {Response} response
 * @returns {Response}
 */
function withDefaultCacheControl(response) {
    if (response.headers.has('Cache-Control')) {
        return response;
    }
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', DEFAULT_USER_CACHE_CONTROL);
    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
    });
}

/**
 * @param {any} context
 * @returns {Promise<Response>}
 */
async function errorHandling(context) {
    try {
        return withDefaultCacheControl(await context.next());
    } catch (err) {
        return new Response(JSON.stringify({ error: err?.message || 'Internal Server Error' }), {
            status: 500,
            headers: {
                'Content-Type': 'application/json',
                'Cache-Control': DEFAULT_USER_CACHE_CONTROL,
            },
        });
    }
}

/**
 * @param {string} reason
 * @returns {Response}
 */
function unauthorizedJson(reason) {
    return new Response(JSON.stringify({ error: reason }), {
        status: 401,
        headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
        },
    });
}

/**
 * @param {any} context
 * @returns {Promise<Response>}
 */
async function userAuthentication(context) {
    if (context.request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders });
    }

    const sessionResult = await validateSession(context.env, context.request, 'user');
    const sessionUsername = sessionResult.valid ? sessionResult.session?.username : '';
    const normalized = normalizeUsername(sessionUsername);
    if (!normalized) {
        return unauthorizedJson('User login required');
    }

    const db = getDatabase(context.env);
    const registry = await readUserRegistry(db);
    const user = registry.users[normalized];
    if (!user || user.enabled === false) {
        return unauthorizedJson('User account is disabled or deleted');
    }

    if (!context.data || typeof context.data !== 'object') {
        context.data = {};
    }
    context.data.user = {
        username: user.username,
        displayName: user.displayName || user.username,
        homeDir: user.homeDir,
    };

    return context.next();
}

export const onRequest = [errorHandling, userAuthentication];
