// @ts-check
import { handleOAuthCallback } from '../../../../utils/auth/oauth.js';

/** @param {any} context */
export async function onRequest(context) {
    return handleOAuthCallback(context, 'discord');
}
