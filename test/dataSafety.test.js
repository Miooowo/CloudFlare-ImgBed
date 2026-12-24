import assert from 'node:assert/strict';
import { loadFunction, memoryDatabase } from './helpers/loadFunction.js';
import { createContext } from './helpers/context.js';
import { managementFixture } from './helpers/management.js';
import * as passwords from '../functions/utils/auth/passwordHash.js';
import * as deleteBatch from '../functions/utils/deleteBatch.js';

const fileMetadata = (directory) => ({
    Channel: 'CloudflareR2', FileName: 'photo.png', FileType: 'image/png', Directory: directory, TimeStamp: 1,
});

describe('data safety after merging user space and moderation', () => {
    describe('move never deletes or overwrites', () => {
        let fixture, move;

        beforeEach(async () => {
            fixture = await managementFixture();
            move = await loadFunction('functions/api/manage/move/[[path]].js', fixture.mocks);
            await fixture.seed([
                { id: 'users/alice/photo.png', metadata: fileMetadata('users/alice/') },
                { id: 'users/alice/trip/photo.png', metadata: fileMetadata('users/alice/trip/') },
            ]);
        });

        for (const [title, dist] of [['its own folder', 'users/alice'], ['a folder with the same name in it', 'users/alice/trip']]) {
            it(`refuses to move a file into ${title}`, async () => {
                const id = 'users/alice/photo.png';
                const ctx = createContext(`https://test/api/manage/move/${id}?dist=${dist}`, {
                    method: 'POST', env: fixture.env, params: { path: encodeURIComponent(id.replaceAll('/', ',')) },
                });
                assert.equal((await move.onRequest(ctx)).status, 409);
                for (const kept of [id, 'users/alice/trip/photo.png']) {
                    assert.equal(fixture.objects.get(kept), 'file-content');
                    assert.ok(await fixture.db.getWithMetadata(kept));
                }
            });
        }
    });

    it('WebDAV MOVE onto itself or a parent deletes nothing', async () => {
        const db = memoryDatabase();
        await db.put('users/alice/photo.png', '', { metadata: fileMetadata('users/alice/') });
        const calls = [];
        const dav = await loadFunction('functions/dav/[[path]].js', {
            getDatabase: () => db,
            fetchOthersConfig: async () => ({ webDAV: { enabled: true } }),
        }, { fetch: async (...args) => { calls.push(args); return new Response('{}'); } });
        for (const destination of ['users/alice/photo.png', 'users/alice']) {
            const response = await dav.onRequest({
                env: {}, params: {},
                request: new Request('https://test/dav/users/alice/photo.png', {
                    method: 'MOVE', headers: { Destination: `https://test/dav/${destination}` },
                }),
            });
            assert.equal(response.status, 403);
            assert.equal(await response.text(), 'Source and destination must not overlap');
        }
        assert.deepEqual(calls, []);
    });

    it('does not let a new account take over a folder that still has files', async () => {
        const db = memoryDatabase();
        await db.put('users/alice/photo.png', '', { metadata: fileMetadata('users/alice/') });
        const users = await loadFunction('functions/api/manage/users.js', { getDatabase: () => db, ...passwords });
        const register = await loadFunction('functions/api/auth/register.js', { getDatabase: () => db, ...passwords });
        for (const handler of [users.onRequest, register.onRequestPost]) {
            const response = await handler({
                env: {},
                request: new Request('https://test/api', {
                    method: 'POST', body: JSON.stringify({ username: 'alice', password: 'Str0ng-pass-9' }),
                }),
            });
            assert.equal(response.status, 409, await response.clone().text());
            assert.match((await response.json()).error, /仍有文件/);
        }
    });

    it('dedup delete rejects the whole batch when it contains a user file', async () => {
        const db = memoryDatabase();
        await db.put('a.png', '', { metadata: fileMetadata('') });
        await db.put('legacy.png', '', { metadata: fileMetadata('users/alice/') });
        const deleted = [];
        const duplicates = await loadFunction('functions/api/manage/dedup/duplicates.js');
        const route = await loadFunction('functions/api/manage/dedup/delete.js', {
            getDatabase: () => db,
            ...deleteBatch,
            ...duplicates,
            onRequest: async (ctx) => { deleted.push(...(await ctx.request.json()).fileIds); return new Response('{}'); },
        });
        const post = (fileIds) => route.onRequest({
            env: {},
            request: new Request('https://test/api/manage/dedup/delete', { method: 'POST', body: JSON.stringify({ fileIds }) }),
        });
        for (const userFile of ['users/alice/photo.png', '/Users/alice/photo.png', 'legacy.png']) {
            assert.equal((await post(['a.png', userFile])).status, 403, userFile);
        }
        assert.deepEqual(deleted, []);
        assert.equal((await post(['a.png'])).status, 200);
        assert.deepEqual(deleted, ['a.png']);
    });

    it('HuggingFace commit cannot overwrite a record or point at another storage file', async () => {
        const db = memoryDatabase();
        await db.put('taken.png', '', { metadata: { Channel: 'HuggingFace' } });
        const commit = await loadFunction('functions/upload/huggingface/commitUpload.js', {
            getDatabase: () => db,
            userAuthCheck: async () => true,
            sanitizeUploadFolder: value => value,
            createResponse: (body, init) => new Response(body, init),
            fetchUploadConfig: async () => ({ huggingface: { channels: [{ token: 't', repo: 'r' }] } }),
            checkUploadFormat: () => null,
            resolveUploadExpiry: async () => ({}),
        });
        const uuid = '00000000-0000-4000-8000-000000000000';
        const post = (fullId, filePath) => commit.onRequestPost({
            env: {}, waitUntil: () => {},
            request: new Request('https://test/upload/huggingface/commitUpload', {
                method: 'POST', body: JSON.stringify({ fullId, filePath, sha256: 'x', fileSize: 1, fileName: fullId }),
            }),
        });
        assert.equal((await post('taken.png', `${uuid}_taken.png`)).status, 409);
        assert.equal((await post('new.png', 'users/alice/secret.png')).status, 400);
        assert.equal((await post('new.png', `users/alice/${uuid}_new.png`)).status, 400);
    });
});
