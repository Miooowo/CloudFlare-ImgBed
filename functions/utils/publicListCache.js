import { getDatabase } from './databaseAdapter.js';

// 目录列表缓存在各个机房各自保存 24 小时。索引后来补齐时，旧机房仍会返回当时的数量。
// 代数放进缓存键后，任意一次索引更新都会让所有机房同时失效。
export const PUBLIC_LIST_CACHE_VERSION = '2';
const GEN_KEY = 'manage@publicList@gen';

export function publicListCacheKey(origin, dir, recursive, generation) {
    const cacheDir = String(dir || '').replace(/\/$/, '');
    const gen = Number.isFinite(generation) && generation > 0 ? generation : 0;
    return `${origin}/api/publicFileList?dir=${cacheDir}&recursive=${!!recursive}&v=${PUBLIC_LIST_CACHE_VERSION}&gen=${gen}`;
}

export async function readPublicListGeneration(env) {
    try {
        const value = await getDatabase(env).get(GEN_KEY);
        const gen = Number.parseInt(value, 10);
        return Number.isFinite(gen) && gen > 0 ? gen : 0;
    } catch (error) {
        console.error('Failed to read public list generation:', error);
        return 0;
    }
}

export async function bumpPublicListGeneration(env) {
    const db = getDatabase(env);
    const next = await readPublicListGeneration(env) + 1;
    await db.put(GEN_KEY, String(next));
    return next;
}
