// @ts-check
/**
 * 同源完成第三方账号绑定（配合 SameSite=Strict user_session 使用）
 * POST /api/user/oauth/bind-complete
 */
import { handleOAuthBindComplete } from '../../../utils/auth/oauth.js';

/** @param {any} context */
export async function onRequest(context) {
    return handleOAuthBindComplete(context);
}
