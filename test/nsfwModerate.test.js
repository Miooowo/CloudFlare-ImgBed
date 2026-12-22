import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { loadFunction, memoryDatabase } from './helpers/loadFunction.js';
import * as responses from '../functions/utils/apiResponse.js';
import { png } from './helpers/files.js';
import {
    computeNsfwScore,
    scoreToLabel,
    isImageFile,
    isUploadEndpoint,
    shouldEnableClientModeration,
} from '../frontend-dist/js/nsfw-moderate.js';

describe('nsfwjs client-side moderation', () => {
    it('computes NSFW score and maps thresholds consistently on the frontend', () => {
        const predictions = [
            { className: 'Neutral', probability: 0.1 },
            { className: 'Drawing', probability: 0.05 },
            { className: 'Porn', probability: 0.5 },
            { className: 'Hentai', probability: 0.2 },
            { className: 'Sexy', probability: 0.15 },
        ];
        const score = computeNsfwScore(predictions);
        assert.ok(Math.abs(score - 0.85) < 1e-9);
        assert.equal(scoreToLabel(score), 'teen');
        assert.equal(scoreToLabel(0.9), 'adult');
        assert.equal(scoreToLabel(0.69), 'everyone');
        assert.equal(scoreToLabel(NaN), 'everyone');
        assert.equal(computeNsfwScore([{ className: 'Porn', probability: 0.9 }, { className: 'Sexy', probability: 0.5 }]), 1);
    });

    it('detects image uploads that should be moderated in the browser', () => {
        assert.equal(isImageFile({ type: 'image/png' }), true);
        assert.equal(isImageFile({ type: 'image/webp' }), true);
        assert.equal(isImageFile({ type: 'image/svg+xml' }), false);
        assert.equal(isImageFile({ type: 'application/pdf' }), false);

        assert.equal(isUploadEndpoint('/upload?uploadChannel=cfr2', 'POST', 'https://img.test/'), true);
        assert.equal(isUploadEndpoint('/upload?uploadChannel=cfr2&chunked=true', 'POST', 'https://img.test/'), false);
        assert.equal(isUploadEndpoint('/upload?initChunked=true', 'POST', 'https://img.test/'), false);
        assert.equal(isUploadEndpoint('/upload?cleanup=true', 'GET', 'https://img.test/'), false);
        assert.equal(isUploadEndpoint('/api/manage/list', 'POST', 'https://img.test/'), false);

        assert.equal(shouldEnableClientModeration({ moderate: { clientSide: true } }), true);
        assert.equal(shouldEnableClientModeration({ moderate: { clientSide: false } }), false);
        assert.equal(shouldEnableClientModeration(null), false);
    });

    it('accepts valid client labels when nsfwjs channel has no server API path', async () => {
        const tools = await loadFunction('functions/upload/uploadTools.js', {
            fetchSecurityConfig: async () => ({
                upload: { moderate: { enabled: true, channel: 'nsfwjs', nsfwApiPath: '' } },
            }),
        });
        assert.equal(tools.normalizeClientModerateLabel('ADULT'), 'adult');
        assert.equal(tools.normalizeClientModerateLabel(' teen '), 'teen');
        assert.equal(tools.normalizeClientModerateLabel('invalid'), null);
        assert.equal(await tools.moderateContent({}, 'https://img.test/a.png', 'adult'), 'adult');
        assert.equal(await tools.moderateContent({}, 'https://img.test/a.png', 'teen'), 'teen');
        assert.equal(await tools.moderateContent({}, 'https://img.test/a.png', 'everyone'), 'everyone');
        assert.equal(await tools.moderateContent({}, 'https://img.test/a.png', 'hacked'), 'None');
    });

    it('keeps server API precedence and falls back to client label if API fails', async () => {
        const originalFetch = globalThis.fetch;
        try {
            const tools = await loadFunction('functions/upload/uploadTools.js', {
                fetchSecurityConfig: async () => ({
                    upload: { moderate: { enabled: true, channel: 'nsfwjs', nsfwApiPath: 'https://nsfw.example/check' } },
                }),
            });

            globalThis.fetch = async () => new Response(JSON.stringify({ score: 0.95 }), { status: 200 });
            assert.equal(await tools.moderateContent({}, 'https://img.test/a.png', 'everyone'), 'adult');

            globalThis.fetch = async () => new Response('down', { status: 502 });
            assert.equal(await tools.moderateContent({}, 'https://img.test/a.png', 'teen'), 'teen');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it('exposes non-secret moderate flags in /api/userConfig', async () => {
        const route = await loadFunction('functions/api/userConfig.js', {
            fetchPageConfig: async () => ({ config: [] }),
            fetchUploadConfig: async () => ({ fileExpiry: { enabled: false } }),
            fetchSecurityConfig: async () => ({
                upload: {
                    moderate: {
                        enabled: true,
                        channel: 'nsfwjs',
                        moderateContentApiKey: 'secret-key',
                        nsfwApiPath: '',
                    },
                },
            }),
        });
        const res = await route.onRequest({ env: {} });
        const json = await res.json();
        assert.deepEqual(json.moderate, {
            enabled: true,
            channel: 'nsfwjs',
            clientSide: true,
        });
        assert.equal('moderateContentApiKey' in json.moderate, false);
        assert.equal('nsfwApiPath' in json.moderate, false);
    });

    it('stores validated nsfwLabel from FormData on upload', async () => {
        const db = memoryDatabase();
        const waits = [];
        const tools = await loadFunction('functions/upload/uploadTools.js', {
            getDatabase: () => db,
            fetchSecurityConfig: async () => ({
                upload: { moderate: { enabled: true, channel: 'nsfwjs', nsfwApiPath: '' } },
            }),
        });
        const route = await loadFunction('functions/upload/index.js', {
            ...tools,
            ...responses,
            getDatabase: () => db,
            checkDatabaseConfig: () => ({ usingD1: false }),
            fetchSecurityConfig: async () => ({
                upload: { moderate: { enabled: true, channel: 'nsfwjs', nsfwApiPath: '' } },
            }),
            fetchUploadConfig: async () => ({
                cfr2: { channels: [{ name: 'mock', publicUrl: 'https://r2.test' }] },
            }),
            fetchPageConfig: async () => ({ config: [] }),
            userAuthCheck: async () => true,
            UnauthorizedResponse: () => new Response('Unauthorized', { status: 401 }),
            isBlockedUploadIp: async () => false,
            getIPAddress: async () => '',
            getUploadIp: () => '',
            endUpload: async () => {},
            resolveUploadExpiry: async () => ({ expiresAt: null }),
        });

        const form = new FormData();
        form.set('file', new File([png()], 'photo.png', { type: 'image/png' }));
        form.set('nsfwLabel', 'adult');

        const res = await route.onRequest({
            request: new Request('https://test/upload?uploadChannel=cfr2', { method: 'POST', body: form }),
            url: new URL('https://test/upload?uploadChannel=cfr2'),
            env: {
                img_r2: {
                    async put() {},
                },
            },
            waitUntil(p) { waits.push(p); },
        });
        assert.equal(res.status, 200);
        const [{ src }] = await res.json();
        const record = await db.getWithMetadata(src.slice('/file/'.length));
        assert.equal(record.metadata.Label, 'adult');
        await Promise.all(waits);
    });

    it('allows non-whitelisted files even when whiteListMode is true while blocking Block and adult items', async () => {
        const originalFetch = globalThis.fetch;
        try {
            globalThis.fetch = async (target) => new Response(`blocked:${target}`, { status: 403 });
            const fileTools = await loadFunction('functions/file/fileTools.js');
            const makeCtx = () => ({
                url: new URL('https://img.test/file/a.png'),
                securityConfig: { access: { whiteListMode: true } },
                fileAccess: {},
            });

            const normalRes = await fileTools.returnWithCheck(makeCtx(), {
                metadata: { ListType: 'None', Label: 'everyone' },
            });
            assert.equal(normalRes.status, 200);

            const whiteAdultRes = await fileTools.returnWithCheck(makeCtx(), {
                metadata: { ListType: 'White', Label: 'adult' },
            });
            assert.equal(whiteAdultRes.status, 200);

            const blockRes = await fileTools.returnWithCheck(makeCtx(), {
                metadata: { ListType: 'Block', Label: 'everyone' },
            });
            assert.notEqual(blockRes.status, 200);

            const adultRes = await fileTools.returnWithCheck(makeCtx(), {
                metadata: { ListType: 'None', Label: 'adult' },
            });
            assert.notEqual(adultRes.status, 200);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });
});
