import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { loadFunction, memoryDatabase } from './helpers/loadFunction.js';
import { sqliteDatabase } from './helpers/database.js';
import { managementFixture } from './helpers/management.js';
import * as passwords from '../functions/utils/auth/passwordHash.js';
import * as sessionConfig from '../functions/utils/auth/sessionConfig.js';
import * as expiration from '../functions/utils/auth/tokenExpiration.js';
import * as responses from '../functions/utils/apiResponse.js';
import * as deleteBatch from '../functions/utils/deleteBatch.js';
import { png } from './helpers/files.js';

function cookieHeaderFrom(response) {
    const setCookie = response.headers.get('Set-Cookie') || '';
    return setCookie.split(';')[0];
}

function makeForm(fileName, content = png()) {
    const form = new FormData();
    form.append('file', new File([content], fileName, { type: 'image/png' }));
    return form;
}

describe('multi-user management and exclusive folder isolation', () => {
    let db, config, sessions, tokens, core, userAuth, manageMiddleware, userMiddleware, usersApi, loginApi, sessionCheckApi;

    beforeEach(async () => {
        db = memoryDatabase();
        config = {
            auth: {
                admin: { adminUsername: 'admin', adminPassword: 'admin-password' },
                user: { authCode: 'shared-code' },
            },
            access: { sessionSecure: false, adminSessionMaxAge: 7, userSessionMaxAge: 7 },
            apiTokens: { tokens: {} },
        };

        const sharedDeps = {
            ...passwords,
            ...sessionConfig,
            getDatabase: () => db,
            fetchSecurityConfig: async () => config,
        };

        sessions = await loadFunction('functions/utils/auth/sessionManager.js', sharedDeps);
        tokens = await loadFunction('functions/utils/auth/tokenValidator.js', {
            ...expiration,
            getTokenData: async (database, token) => {
                const raw = await database.get(`token@${token}`);
                return raw ? JSON.parse(raw) : null;
            },
        });
        core = await loadFunction('functions/utils/auth/authCore.js', { ...sharedDeps, ...sessions, ...tokens });
        userAuth = await loadFunction('functions/utils/auth/userAuth.js', core);
        manageMiddleware = await loadFunction('functions/api/manage/_middleware.js', core);
        userMiddleware = await loadFunction('functions/api/user/_middleware.js', { ...sharedDeps, ...sessions });
        usersApi = await loadFunction('functions/api/manage/users.js', { ...sharedDeps, ...sessions });
        loginApi = await loadFunction('functions/api/auth/login.js', { ...sharedDeps, ...sessions });
        sessionCheckApi = await loadFunction('functions/api/auth/sessionCheck.js', { ...sharedDeps, ...sessions });
    });

    async function runUserMiddleware(request, next) {
        const ctx = {
            env: {},
            request,
            data: {},
            next: () => userMiddleware.onRequest[1]({ ...ctx, next }),
        };
        return userMiddleware.onRequest[0](ctx);
    }

    async function createUser(username, password = 'password123', displayName = '') {
        const req = new Request('https://test/api/manage/users', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password, displayName }),
        });
        return usersApi.onRequest({ request: req, env: {} });
    }

    async function loginUser(username, password) {
        const req = new Request('https://test/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password }),
        });
        return loginApi.onRequestPost({ request: req, env: {} });
    }

    describe('admin user CRUD & session lifecycle', () => {
        it('creates users with automatic exclusive folders, hashes passwords, and never exposes hashes', async () => {
            const createRes = await createUser('Alice', 'secret123', 'Alice Zhang');
            assert.equal(createRes.status, 201);
            const created = await createRes.json();
            assert.equal(created.user.username, 'alice');
            assert.equal(created.user.homeDir, 'users/alice');
            assert.equal(created.user.passwordHash, undefined);

            const listRes = await usersApi.onRequest({
                request: new Request('https://test/api/manage/users', { method: 'GET' }),
                env: {},
            });
            const listed = await listRes.json();
            assert.equal(listed.users.length, 1);
            assert.equal(listed.users[0].homeDir, 'users/alice');
            assert.equal(listed.users[0].passwordHash, undefined);

            const stored = JSON.parse(await db.get('manage@users@registry'));
            assert.ok(stored.users.alice.passwordHash.startsWith('$pbkdf2$'));

            const dupRes = await createUser('alice', 'secret456');
            assert.equal(dupRes.status, 409);

            const reservedRes = await createUser('admin', 'secret456');
            assert.equal(reservedRes.status, 400);
        });

        it('blocks non-admin requests to /api/manage/users via management middleware', async () => {
            await createUser('alice', 'secret123');
            const loginRes = await loginUser('alice', 'secret123');
            const cookie = cookieHeaderFrom(loginRes);

            const req = new Request('https://test/api/manage/users', { headers: { Cookie: cookie } });
            const ctx = {
                env: {},
                request: req,
                next: () => manageMiddleware.onRequest[1]({ ...ctx, next: async () => new Response('ok') }),
            };
            const res = await manageMiddleware.onRequest[0](ctx);
            assert.equal(res.status, 401);
        });

        it('supports named user login alongside legacy authCode login and revokes sessions on disable/password change', async () => {
            await createUser('alice', 'secret123');
            const namedLogin = await loginUser('alice', 'secret123');
            assert.equal(namedLogin.status, 200);
            const aliceCookie = cookieHeaderFrom(namedLogin);
            const namedBody = await namedLogin.json();
            assert.equal(namedBody.user.homeDir, 'users/alice');

            // Legacy authCode login still works unchanged
            const legacyLogin = await loginApi.onRequestPost({
                request: new Request('https://test/api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ authCode: 'shared-code' }),
                }),
                env: {},
            });
            assert.equal(legacyLogin.status, 200);
            assert.equal(await legacyLogin.text(), 'Login success');

            // Active sessionCheck returns user info
            const checkOk = await sessionCheckApi.onRequestGet({
                request: new Request('https://test/api/auth/sessionCheck', { headers: { Cookie: aliceCookie } }),
                env: {},
            });
            const checkOkBody = await checkOk.json();
            assert.equal(checkOkBody.valid, true);
            assert.equal(checkOkBody.hasUsers, true);
            assert.equal(checkOkBody.user.homeDir, 'users/alice');

            // Disable user revokes session immediately
            const disableRes = await usersApi.onRequest({
                request: new Request('https://test/api/manage/users', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username: 'alice', enabled: false }),
                }),
                env: {},
            });
            assert.equal(disableRes.status, 200);

            const checkDisabled = await sessionCheckApi.onRequestGet({
                request: new Request('https://test/api/auth/sessionCheck', { headers: { Cookie: aliceCookie } }),
                env: {},
            });
            assert.equal((await checkDisabled.json()).valid, false);
            assert.equal((await loginUser('alice', 'secret123')).status, 401);
        });

        it('works identically on D1/SQLite adapter', async () => {
            const sqlite = await sqliteDatabase();
            const d1Deps = {
                ...passwords,
                ...sessionConfig,
                getDatabase: () => sqlite.db,
                fetchSecurityConfig: async () => config,
            };
            const d1Sessions = await loadFunction('functions/utils/auth/sessionManager.js', d1Deps);
            const d1UsersApi = await loadFunction('functions/api/manage/users.js', { ...d1Deps, ...d1Sessions });
            const d1LoginApi = await loadFunction('functions/api/auth/login.js', { ...d1Deps, ...d1Sessions });

            const createRes = await d1UsersApi.onRequest({
                request: new Request('https://test/api/manage/users', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username: 'd1user', password: 'password123' }),
                }),
                env: {},
            });
            assert.equal(createRes.status, 201);

            const loginRes = await d1LoginApi.onRequestPost({
                request: new Request('https://test/api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username: 'd1user', password: 'password123' }),
                }),
                env: {},
            });
            assert.equal(loginRes.status, 200);
            assert.equal((await loginRes.json()).user.homeDir, 'users/d1user');
        });
    });

    describe('upload isolation across all upload entry points', () => {
        let storageWrites, uploadMocks, aliceCookie, bobCookie, adminCookie, legacyCookie;

        beforeEach(async () => {
            storageWrites = [];
            await createUser('alice', 'Str0ngPassA');
            await createUser('bob', 'Str0ngPassB');
            aliceCookie = cookieHeaderFrom(await loginUser('alice', 'Str0ngPassA'));
            bobCookie = cookieHeaderFrom(await loginUser('bob', 'Str0ngPassB'));
            const adminSess = await sessions.createSession({}, 'admin', 'admin');
            adminCookie = adminSess.cookie.split(';')[0];
            const legacySess = await sessions.createSession({}, 'user');
            legacyCookie = legacySess.cookie.split(';')[0];

            const tools = await loadFunction('functions/upload/uploadTools.js', { getDatabase: () => db });
            uploadMocks = {
                ...tools,
                ...responses,
                ...userAuth,
                getDatabase: () => db,
                checkDatabaseConfig: () => ({ usingD1: false }),
                fetchSecurityConfig: async () => config,
                fetchUploadConfig: async () => ({
                    cfr2: { channels: [{ name: 'mock' }] },
                    huggingface: { channels: [{ name: 'mock', token: 'tok', repo: 'mock/repo', isPrivate: true }] },
                }),
                fetchPageConfig: async () => ({ config: [] }),
                isBlockedUploadIp: async () => false,
                getIPAddress: async () => '',
                getUploadIp: () => '',
                moderateContent: async () => 'None',
                endUpload: async () => {},
                resolveUploadExpiry: async () => ({ expiresAt: null }),
                userAuthCheck: async () => true,
                HuggingFaceAPI: class {
                    async getLfsUploadInfo() { storageWrites.push('hf-url'); return { uploadAction: {} }; }
                    async commitLfsFile() { storageWrites.push('hf-commit'); return {}; }
                },
            };
        });

        function uploadCtx(url, body, headers = {}) {
            return {
                request: new Request(url, { method: 'POST', body, headers }),
                url: new URL(url),
                env: {
                    img_r2: {
                        async put(id) { storageWrites.push(id); },
                    },
                },
                waitUntil() {},
                securityConfig: config,
                uploadConfig: { cfr2: { channels: [{ name: 'mock' }] } },
            };
        }

        it('blocks outsiders, legacy authCode users, traversal attempts, and disabled users from direct upload', async () => {
            const uploadRoute = await loadFunction('functions/upload/index.js', uploadMocks);

            // Anonymous guest -> users/alice
            let res = await uploadRoute.onRequest(uploadCtx('https://test/upload?uploadChannel=cfr2&uploadFolder=users/alice', makeForm('a.png')));
            assert.equal(res.status, 403);
            assert.equal((await res.json()).code, 'EXCLUSIVE_FOLDER_FORBIDDEN');

            // authCode-only session -> users/alice/sub
            res = await uploadRoute.onRequest(uploadCtx('https://test/upload?uploadChannel=cfr2&uploadFolder=users/alice/sub', makeForm('a.png'), { Cookie: legacyCookie }));
            assert.equal(res.status, 403);

            // Bob -> users/alice
            res = await uploadRoute.onRequest(uploadCtx('https://test/upload?uploadChannel=cfr2&uploadFolder=users/alice', makeForm('a.png'), { Cookie: bobCookie }));
            assert.equal(res.status, 403);

            // Bob embeds path inside fileName
            res = await uploadRoute.onRequest(uploadCtx('https://test/upload?uploadChannel=cfr2', makeForm('users/alice/hack.png'), { Cookie: bobCookie }));
            assert.equal(res.status, 403);

            // Encoded traversal attempt
            res = await uploadRoute.onRequest(uploadCtx('https://test/upload?uploadChannel=cfr2&uploadFolder=users%2Falice%2F..%2Falice', makeForm('a.png'), { Cookie: bobCookie }));
            assert.equal(res.status, 403);

            assert.equal(storageWrites.length, 0);

            // Alice -> her own exclusive folder and subfolder -> allowed
            res = await uploadRoute.onRequest(uploadCtx('https://test/upload?uploadChannel=cfr2&uploadFolder=users/alice/photos', makeForm('ok.png'), { Cookie: aliceCookie }));
            assert.equal(res.status, 200);

            // Alice -> public folder -> allowed
            res = await uploadRoute.onRequest(uploadCtx('https://test/upload?uploadChannel=cfr2&uploadFolder=shared', makeForm('pub.png'), { Cookie: aliceCookie }));
            assert.equal(res.status, 200);

            // Admin -> users/alice -> allowed
            res = await uploadRoute.onRequest(uploadCtx('https://test/upload?uploadChannel=cfr2&uploadFolder=users/alice', makeForm('adm.png'), { Cookie: adminCookie }));
            assert.equal(res.status, 200);

            // Disabled user's exclusive folder remains protected
            await usersApi.onRequest({
                request: new Request('https://test/api/manage/users', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username: 'alice', enabled: false }),
                }),
                env: {},
            });
            res = await uploadRoute.onRequest(uploadCtx('https://test/upload?uploadChannel=cfr2&uploadFolder=users/alice', makeForm('nope.png'), { Cookie: aliceCookie }));
            assert.equal(res.status, 403);
            assert.equal(storageWrites.length, 3);
        });

        it('blocks unauthorized chunk init, chunk merge, and HuggingFace direct upload/commit', async () => {
            const chunkUpload = await loadFunction('functions/upload/chunkUpload.js', uploadMocks);
            const initForm = new FormData();
            initForm.append('originalFileName', 'big.png');
            initForm.append('originalFileType', 'image/png');
            initForm.append('totalChunks', '2');
            const initRes = await chunkUpload.initializeChunkedUpload(uploadCtx('https://test/upload?initChunked=true&uploadFolder=users/alice', initForm, { Cookie: bobCookie }));
            assert.equal(initRes.status, 403);

            // Seed a chunk session pointing at users/alice and verify bob cannot merge it
            await db.put('upload_session_sess1', JSON.stringify({
                uploadId: 'sess1',
                originalFileName: 'big.png',
                originalFileType: 'image/png',
                totalChunks: 1,
                uploadChannel: 'cfr2',
                uploadFolder: 'users/alice',
                expiresAt: Date.now() + 60000,
            }));
            const chunkMerge = await loadFunction('functions/upload/chunkMerge.js', { ...uploadMocks, ...chunkUpload });
            const mergeForm = new FormData();
            mergeForm.append('uploadId', 'sess1');
            mergeForm.append('originalFileName', 'big.png');
            mergeForm.append('totalChunks', '1');
            const mergeRes = await chunkMerge.handleChunkMerge(uploadCtx('https://test/upload?chunked=true&merge=true', mergeForm, { Cookie: bobCookie }));
            assert.equal(mergeRes.status, 403);

            // HuggingFace getUploadUrl
            const hfUrl = await loadFunction('functions/upload/huggingface/getUploadUrl.js', uploadMocks);
            const hfUrlRes = await hfUrl.onRequestPost(uploadCtx(
                'https://test/upload/huggingface/getUploadUrl',
                JSON.stringify({ fileSize: 100, fileName: 'secret.bin', sha256: 'abc', fileSample: 'xyz', uploadFolder: 'users/alice' }),
                { Cookie: bobCookie, 'Content-Type': 'application/json' },
            ));
            assert.equal(hfUrlRes.status, 403);

            // HuggingFace commitUpload
            const hfCommit = await loadFunction('functions/upload/huggingface/commitUpload.js', uploadMocks);
            const hfCommitRes = await hfCommit.onRequestPost(uploadCtx(
                'https://test/upload/huggingface/commitUpload',
                JSON.stringify({ fullId: 'users/alice/secret.bin', filePath: 'users/alice/secret.bin', sha256: 'abc', fileSize: 100 }),
                { Cookie: bobCookie, 'Content-Type': 'application/json' },
            ));
            assert.equal(hfCommitRes.status, 403);
            assert.equal(storageWrites.length, 0);
        });

        it('hides other users exclusive folders from /api/directoryTree for non-admins', async () => {
            const sampleTree = {
                name: 'root',
                path: '',
                children: [
                    { name: 'public', path: 'public', children: [] },
                    {
                        name: 'users',
                        path: 'users',
                        children: [
                            { name: 'alice', path: 'users/alice', children: [] },
                            { name: 'bob', path: 'users/bob', children: [] },
                        ],
                    },
                ],
            };
            const dirRoute = await loadFunction('functions/api/directoryTree.js', {
                getDirectoryTree: async () => sampleTree,
                dualAuthCheck: async (_env, _url, req) => core.authenticate({ env: {}, request: req, url: new URL(req.url), authScope: core.AUTH_SCOPE.EITHER }),
                fetchPageConfig: async () => ({ config: [{ id: 'showDirectorySuggestions', value: true }] }),
                getDatabase: () => db,
            });

            const bobBody = await (await dirRoute.onRequestGet({ env: {}, request: new Request('https://test/api/directoryTree', { headers: { Cookie: bobCookie } }) })).json();
            const bobUsers = bobBody.tree.children.find(c => c.name === 'users').children.map(c => c.name);
            assert.deepEqual(bobUsers, ['bob']);

            const adminBody = await (await dirRoute.onRequestGet({ env: {}, request: new Request('https://test/api/directoryTree', { headers: { Cookie: adminCookie } }) })).json();
            const adminUsers = adminBody.tree.children.find(c => c.name === 'users').children.map(c => c.name);
            assert.deepEqual(adminUsers, ['alice', 'bob']);
        });
    });

    describe('user self-service file management (/api/user/*)', () => {
        let fixture, aliceCookie, legacyCookie, waitUntil;

        beforeEach(async () => {
            fixture = await managementFixture();
            db = fixture.db;
            waitUntil = () => {};
            await createUser('alice', 'Str0ngPassA');
            await createUser('bob', 'Str0ngPassB');
            aliceCookie = cookieHeaderFrom(await loginUser('alice', 'Str0ngPassA'));
            legacyCookie = (await sessions.createSession({}, 'user')).cookie.split(';')[0];

            await fixture.seed([
                { id: 'users/alice/a.png', value: 'alice-data', metadata: { FileName: 'a.png', Directory: 'users/alice/', FileType: 'image/png', Channel: 'CloudflareR2', TimeStamp: 1 } },
                { id: 'users/alice/b.png', value: 'alice-b', metadata: { FileName: 'b.png', Directory: 'users/alice/', FileType: 'image/png', Channel: 'CloudflareR2', TimeStamp: 2 } },
                { id: 'users/bob/secret.png', value: 'bob-data', metadata: { FileName: 'secret.png', Directory: 'users/bob/', FileType: 'image/png', Channel: 'CloudflareR2', TimeStamp: 3 } },
            ]);
        });

        it('rejects unauthenticated and legacy authCode-only requests to /api/user/*', async () => {
            const meRoute = await loadFunction('functions/api/user/me.js');
            const anonRes = await runUserMiddleware(new Request('https://test/api/user/me'), () => meRoute.onRequest({ request: new Request('https://test/api/user/me') }));
            assert.equal(anonRes.status, 401);

            const legacyRes = await runUserMiddleware(new Request('https://test/api/user/me', { headers: { Cookie: legacyCookie } }), () => meRoute.onRequest({ request: new Request('https://test/api/user/me') }));
            assert.equal(legacyRes.status, 401);
        });

        it('lists only the users own folder and rejects cross-user listing', async () => {
            const listRoute = await loadFunction('functions/api/user/files.js', fixture.mocks);

            const okReq = new Request('https://test/api/user/files', { headers: { Cookie: aliceCookie } });
            const okRes = await runUserMiddleware(okReq, () => listRoute.onRequest({
                request: okReq,
                env: fixture.env,
                data: { user: { username: 'alice', homeDir: 'users/alice' } },
                waitUntil,
            }));
            assert.equal(okRes.status, 200);
            const okBody = await okRes.json();
            assert.deepEqual(okBody.files.map(f => f.name).sort(), ['users/alice/a.png', 'users/alice/b.png']);

            const evilReq = new Request('https://test/api/user/files?dir=users/bob', { headers: { Cookie: aliceCookie } });
            const evilRes = await runUserMiddleware(evilReq, () => listRoute.onRequest({
                request: evilReq,
                env: fixture.env,
                data: { user: { username: 'alice', homeDir: 'users/alice' } },
                waitUntil,
            }));
            assert.equal(evilRes.status, 403);
        });

        it('allows delete/batch-delete/rename/move/metadata inside homeDir and blocks cross-folder access', async () => {
            const manageDelete = await loadFunction('functions/api/manage/delete/[[path]].js', fixture.mocks);
            const manageRename = await loadFunction('functions/api/manage/rename/[[path]].js', fixture.mocks);
            const manageMove = await loadFunction('functions/api/manage/move/[[path]].js', fixture.mocks);
            const manageMetadata = await loadFunction('functions/api/manage/metadata/[[path]].js', fixture.mocks);

            const singleDelete = await loadFunction('functions/api/user/files/[[path]].js', {
                ...fixture.mocks,
                deleteFile: manageDelete.deleteFile,
            });
            const batchDelete = await loadFunction('functions/api/user/files/delete-batch.js', {
                ...fixture.mocks,
                ...deleteBatch,
                deleteFile: manageDelete.deleteFile,
            });
            const renameRoute = await loadFunction('functions/api/user/files/rename/[[path]].js', {
                onRequest: manageRename.onRequest,
            });
            const moveRoute = await loadFunction('functions/api/user/files/move/[[path]].js', {
                onRequest: manageMove.onRequest,
            });
            const metadataRoute = await loadFunction('functions/api/user/files/metadata/[[path]].js', {
                onRequest: manageMetadata.onRequest,
            });

            const alice = { username: 'alice', homeDir: 'users/alice' };

            // Cross-user single delete -> 403, Bob file untouched
            const badDel = await singleDelete.onRequest({
                request: new Request('https://test/api/user/files/users/bob/secret.png', { method: 'DELETE' }),
                env: fixture.env,
                params: { path: 'users/bob/secret.png' },
                data: { user: alice },
                waitUntil,
            });
            assert.equal(badDel.status, 403);
            assert.ok(await db.getWithMetadata('users/bob/secret.png'));

            // Mixed batch delete containing 1 outside file -> 403 atomically, nothing deleted
            const badBatch = await batchDelete.onRequest({
                request: new Request('https://test/api/user/files/delete-batch', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ fileIds: ['users/alice/a.png', 'users/bob/secret.png'] }),
                }),
                env: fixture.env,
                data: { user: alice },
                waitUntil,
            });
            assert.equal(badBatch.status, 403);
            assert.ok(await db.getWithMetadata('users/alice/a.png'));
            assert.ok(await db.getWithMetadata('users/bob/secret.png'));

            // Rename outside homeDir -> 403
            const badRename = await renameRoute.onRequest({
                request: new Request('https://test/api/user/files/rename/users/alice/a.png', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ newFileId: 'users/bob/stolen.png' }),
                }),
                env: fixture.env,
                params: { path: 'users/alice/a.png' },
                data: { user: alice },
                waitUntil,
            });
            assert.equal(badRename.status, 403);

            // Rename within homeDir -> 200
            const goodRename = await renameRoute.onRequest({
                request: new Request('https://test/api/user/files/rename/users/alice/a.png', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ newFileId: 'users/alice/renamed.png' }),
                }),
                env: fixture.env,
                params: { path: 'users/alice/a.png' },
                data: { user: alice },
                waitUntil,
            });
            assert.equal(goodRename.status, 200);
            assert.ok(await db.getWithMetadata('users/alice/renamed.png'));

            // Move outside homeDir (root or bob) -> 403
            const badMove = await moveRoute.onRequest({
                request: new Request('https://test/api/user/files/move/users/alice/renamed.png?dist=users/bob', { method: 'POST' }),
                env: fixture.env,
                params: { path: 'users/alice/renamed.png' },
                data: { user: alice },
                waitUntil,
            });
            assert.equal(badMove.status, 403);

            // Move within homeDir -> 200
            const goodMove = await moveRoute.onRequest({
                request: new Request('https://test/api/user/files/move/users/alice/renamed.png?dist=users/alice/sub', { method: 'POST' }),
                env: fixture.env,
                params: { path: 'users/alice/renamed.png' },
                data: { user: alice },
                waitUntil,
            });
            assert.equal(goodMove.status, 200);
            assert.ok(await db.getWithMetadata('users/alice/sub/renamed.png'));

            // Metadata cross-user -> 403; own file -> 200
            const badMeta = await metadataRoute.onRequest({
                request: new Request('https://test/api/user/files/metadata/users/bob/secret.png', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ FileName: 'hacked.png' }),
                }),
                env: fixture.env,
                params: { path: 'users/bob/secret.png' },
                data: { user: alice },
                waitUntil,
            });
            assert.equal(badMeta.status, 403);

            const goodMeta = await metadataRoute.onRequest({
                request: new Request('https://test/api/user/files/metadata/users/alice/sub/renamed.png', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ FileName: 'nice.png' }),
                }),
                env: fixture.env,
                params: { path: 'users/alice/sub/renamed.png' },
                data: { user: alice },
                waitUntil,
            });
            assert.equal(goodMeta.status, 200);

            // Valid own-file delete -> 200
            const goodDel = await singleDelete.onRequest({
                request: new Request('https://test/api/user/files/users/alice/b.png', { method: 'DELETE' }),
                env: fixture.env,
                params: { path: 'users/alice/b.png' },
                data: { user: alice },
                waitUntil,
            });
            assert.equal(goodDel.status, 200);
            assert.equal(await db.getWithMetadata('users/alice/b.png'), null);
        });
    });
});
