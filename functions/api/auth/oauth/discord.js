// @ts-check
import { handleOAuthStart } from '../../../utils/auth/oauth.js';

/** @param {any} context */
export async function onRequest(context) {
    return handleOAuthStart(context, 'discord');
}
