// @ts-check
/**
 * 返回已启用的第三方登录平台状态（不泄露密钥）
 * GET /api/auth/oauth/providers
 */
import { listOAuthProvidersStatus } from '../../../utils/auth/oauth.js';

/**
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function onRequest(context) {
    if (context.request.method !== 'GET') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
            status: 405,
            headers: { 'Content-Type': 'application/json' },
        });
    }
    return new Response(JSON.stringify({
        providers: listOAuthProvidersStatus(context.env),
    }), {
        status: 200,
        headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
        },
    });
}
