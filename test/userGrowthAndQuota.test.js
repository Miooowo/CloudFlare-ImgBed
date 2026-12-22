import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { loadFunction, memoryDatabase } from './helpers/loadFunction.js';
import { sqliteDatabase } from './helpers/database.js';
import * as passwords from '../functions/utils/auth/passwordHash.js';
import * as sessionConfig from '../functions/utils/auth/sessionConfig.js';
import * as expiration from '../functions/utils/auth/tokenExpiration.js';
import * as responses from '../functions/utils/apiResponse.js';
import {
    readUserRegistry,
    resolveUserVipPolicy,
    writeUserRegistry,
} from '../functions/utils/auth/userSpace.js';
import { checkAndConsumeUploadQuota, getUploadQuotaStatus } from '../functions/utils/auth/uploadQuota.js';
import { png } from './helpers/files.js';

function cookieHeaderFrom(response) {
    return (response.headers.get('Set-Cookie') || '').split(';')[0];
}

function makeForm(fileName = 'a.png') {
    const form = new FormData();
    form.append('file', new File([png()], fileName, { type: 'image/png' }));
    return form;
}

describe('self-registration, invite VIP tiers, and upload quota/cooldown', () => {
    let db, config, sessions, tokens, core, userAuth, usersApi, registerApi, loginApi, quotaApi, sessionCheckApi, userMeApi;

    beforeEach(async () => {
        db = memoryDatabase();
        config = {
            auth: {
                admin: { adminUsername: 'admin', adminPassword: 'admin-password' },
                user: { authCode: '' },
            },
            access: { sessionSecure: false, adminSessionMaxAge: 7, userSessionMaxAge: 7 },
            apiTokens: { tokens: {} },
        };

        const deps = {
            ...passwords,
            ...sessionConfig,
            getDatabase: () => db,
            fetchSecurityConfig: async () => config,
        };
        sessions = await loadFunction('functions/utils/auth/sessionManager.js', deps);
        tokens = await loadFunction('functions/utils/auth/tokenValidator.js', {
            ...expiration,
            getTokenData: async (database, token) => {
                const raw = await database.get(`token@${token}`);
                return raw ? JSON.parse(raw) : null;
            },
        });
        core = await loadFunction('functions/utils/auth/authCore.js', { ...deps, ...sessions, ...tokens });
        userAuth = await loadFunction('functions/utils/auth/userAuth.js', core);
        usersApi = await loadFunction('functions/api/manage/users.js', { ...deps, ...sessions });
        registerApi = await loadFunction('functions/api/auth/register.js', { ...deps, ...sessions });
        loginApi = await loadFunction('functions/api/auth/login.js', { ...deps, ...sessions });
        quotaApi = await loadFunction('functions/api/uploadQuota.js', deps);
        sessionCheckApi = await loadFunction('functions/api/auth/sessionCheck.js', { ...deps, ...sessions });
        userMeApi = await loadFunction('functions/api/user/me.js', deps);
    });

    async function registerUser({ username, password = 'password123', displayName = '', inviteCode = '', ip = '203.0.113.10' }) {
        const headers = { 'Content-Type': 'application/json' };
        if (ip) headers['cf-connecting-ip'] = ip;
        const req = new Request('https://test/api/auth/register', {
            method: 'POST',
            headers,
            body: JSON.stringify({ username, password, displayName, inviteCode }),
        });
        return registerApi.onRequestPost({ request: req, env: {} });
    }

    it('maps cumulative valid referral counts to exact VIP tier limits and cooldowns', () => {
        const cases = [
            [0, 'VIP0', 15, 15, 'VIP1', 1],
            [1, 'VIP1', 20, 10, 'VIP2', 3],
            [3, 'VIP1', 20, 10, 'VIP2', 1],
            [4, 'VIP2', 25, 8, 'VIP3', 5],
            [8, 'VIP2', 25, 8, 'VIP3', 1],
            [9, 'VIP3', 30, 6, null, 0],
            [20, 'VIP3', 30, 6, null, 0],
        ];
        for (const [count, tier, maxFiles, cooldownSec, nextTier, invitesNeeded] of cases) {
            const p = resolveUserVipPolicy(count);
            assert.equal(p.tier, tier);
            assert.equal(p.maxFiles, maxFiles);
            assert.equal(p.cooldownSec, cooldownSec);
            assert.equal(p.nextTier, nextTier);
            assert.equal(p.invitesNeeded, invitesNeeded);
        }
    });

    it('supports open, invite_only, and closed registration modes plus admin seed code', async () => {
        // Default open mode: invite code optional, auto-assigns homeDir and unique inviteCode
        const openRes = await registerUser({ username: 'alice', ip: '198.51.100.1' });
        assert.equal(openRes.status, 201);
        const openBody = await openRes.json();
        assert.equal(openBody.user.homeDir, 'users/alice');
        assert.equal(openBody.user.vip.tier, 'VIP0');
        assert.match(openBody.user.inviteCode, /^[A-Z2-9]{8}$/);
        assert.ok(openRes.headers.get('Set-Cookie'));

        // Switch to invite_only + generate admin seed code
        const patchRes = await usersApi.onRequest({
            request: new Request('https://test/api/manage/users', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    settings: { registrationMode: 'invite_only', regenerateAdminInviteCode: true },
                }),
            }),
            env: {},
        });
        assert.equal(patchRes.status, 200);
        const seedCode = (await patchRes.json()).settings.adminInviteCode;
        assert.match(seedCode, /^[A-Z2-9]{8}$/);

        // Missing invite code rejected in invite_only mode
        assert.equal((await registerUser({ username: 'noinvite', ip: '198.51.100.2' })).status, 400);

        // Admin seed code works
        const seedReg = await registerUser({ username: 'bob', inviteCode: seedCode, ip: '198.51.100.2' });
        assert.equal(seedReg.status, 201);
        assert.equal((await seedReg.json()).referralCounted, false);

        // Closed mode blocks even with valid invite code
        await usersApi.onRequest({
            request: new Request('https://test/api/manage/users', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ settings: { registrationMode: 'closed' } }),
            }),
            env: {},
        });
        assert.equal((await registerUser({ username: 'charlie', inviteCode: seedCode, ip: '198.51.100.3' })).status, 403);
    });

    it('enforces anti-Sybil daily IP cap, same-IP non-crediting, disabled inviter rejection, and VIP0->VIP3 progression', async () => {
        const aliceRes = await registerUser({ username: 'alice', ip: '203.0.113.1' });
        const aliceCode = (await aliceRes.json()).user.inviteCode;

        // Same IP referral succeeds but does NOT credit Alice
        const sameIp = await registerUser({ username: 'sameip1', inviteCode: aliceCode, ip: '203.0.113.1' });
        assert.equal(sameIp.status, 201);
        assert.equal((await sameIp.json()).referralCounted, false);

        // Daily IP cap = 3: 3rd succeeds, 4th from same IP returns 429
        assert.equal((await registerUser({ username: 'sameip2', ip: '203.0.113.1' })).status, 201);
        assert.equal((await registerUser({ username: 'sameip3', ip: '203.0.113.1' })).status, 429);

        // Distinct IP referrals upgrade Alice: 1 -> VIP1, 4 -> VIP2, 9 -> VIP3
        for (let i = 1; i <= 9; i++) {
            const res = await registerUser({
                username: `friend_${i}`,
                inviteCode: aliceCode,
                ip: `192.0.2.${i}`,
            });
            assert.equal(res.status, 201);
            const body = await res.json();
            assert.equal(body.referralCounted, true);

            const reg = await readUserRegistry(db);
            const expectedTier = i >= 9 ? 'VIP3' : i >= 4 ? 'VIP2' : 'VIP1';
            assert.equal(resolveUserVipPolicy(reg.users.alice.referralCount).tier, expectedTier);
        }

        // Disabled user's invite code is rejected
        await usersApi.onRequest({
            request: new Request('https://test/api/manage/users', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: 'alice', enabled: false }),
            }),
            env: {},
        });
        assert.equal((await registerUser({ username: 'blockedref', inviteCode: aliceCode, ip: '198.51.100.99' })).status, 400);
    });

    it('enforces self-registration and VIP referral tracking on D1/SQLite', async () => {
        const sqlite = await sqliteDatabase();
        const d1Deps = { ...passwords, ...sessionConfig, getDatabase: () => sqlite.db, fetchSecurityConfig: async () => config };
        const d1Sessions = await loadFunction('functions/utils/auth/sessionManager.js', d1Deps);
        const d1Reg = await loadFunction('functions/api/auth/register.js', { ...d1Deps, ...d1Sessions });

        const aRes = await d1Reg.onRequestPost({
            request: new Request('https://test/api/auth/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.50' },
                body: JSON.stringify({ username: 'sqlalice', password: 'password123' }),
            }),
            env: {},
        });
        assert.equal(aRes.status, 201);
        const aCode = (await aRes.json()).user.inviteCode;

        const bRes = await d1Reg.onRequestPost({
            request: new Request('https://test/api/auth/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.51' },
                body: JSON.stringify({ username: 'sqlbob', password: 'password123', inviteCode: aCode }),
            }),
            env: {},
        });
        assert.equal(bRes.status, 201);
        const reg = await readUserRegistry(sqlite.db);
        assert.equal(reg.users.sqlalice.referralCount, 1);
        assert.equal(resolveUserVipPolicy(reg.users.sqlalice.referralCount).tier, 'VIP1');
    });

    it('enforces guest (1/30s), VIP0 (15/15s), VIP1 (20/10s), VIP2 (25/8s), VIP3 (30/6s), and admin exemption', async () => {
        const t0 = 1_700_000_000_000;

        // Guest: 1 allowed -> immediate 2nd blocked 429 -> after 30s allowed again
        const guest = { isAdmin: false, username: '', homeDir: '' };
        assert.equal((await checkAndConsumeUploadQuota({ db, actor: guest, uploadIp: '198.51.100.5', now: t0 })).allowed, true);
        const gBlocked = await checkAndConsumeUploadQuota({ db, actor: guest, uploadIp: '198.51.100.5', now: t0 + 1000 });
        assert.equal(gBlocked.allowed, false);
        assert.equal(gBlocked.status, 429);
        assert.equal(gBlocked.retryAfterSec, 29);
        assert.equal((await checkAndConsumeUploadQuota({ db, actor: guest, uploadIp: '198.51.100.5', now: t0 + 30_000 })).allowed, true);

        // VIP0 -> VIP3 exhaustion and exact cooldown recovery
        const tiers = [
            { name: 'u0', ref: 0, max: 15, cd: 15 },
            { name: 'u1', ref: 1, max: 20, cd: 10 },
            { name: 'u2', ref: 4, max: 25, cd: 8 },
            { name: 'u3', ref: 9, max: 30, cd: 6 },
        ];
        const registry = await readUserRegistry(db);
        for (const t of tiers) {
            registry.users[t.name] = {
                username: t.name,
                displayName: t.name,
                passwordHash: 'x',
                homeDir: `users/${t.name}`,
                enabled: true,
                referralCount: t.ref,
                createdAt: t0,
                updatedAt: t0,
            };
        }
        await writeUserRegistry(db, registry);

        for (const t of tiers) {
            const actor = { isAdmin: false, username: t.name, homeDir: `users/${t.name}` };
            for (let i = 0; i < t.max; i++) {
                const ok = await checkAndConsumeUploadQuota({ db, actor, now: t0 + i * 10 });
                assert.equal(ok.allowed, true, `${t.name} upload #${i + 1} should pass`);
            }
            const blocked = await checkAndConsumeUploadQuota({ db, actor, now: t0 + t.max * 10 });
            assert.equal(blocked.allowed, false, `${t.name} upload #${t.max + 1} should be blocked`);
            assert.equal(blocked.status, 429);
            assert.equal(blocked.cooldownSec, t.cd);

            const recovered = await checkAndConsumeUploadQuota({
                db,
                actor,
                now: t0 + (t.max - 1) * 10 + t.cd * 1000,
            });
            assert.equal(recovered.allowed, true, `${t.name} should recover after ${t.cd}s cooldown`);
        }

        // Admin exempt even after 35 consecutive uploads
        const admin = { isAdmin: true, username: '', homeDir: '' };
        for (let i = 0; i < 35; i++) {
            const res = await checkAndConsumeUploadQuota({ db, actor: admin, now: t0 });
            assert.equal(res.allowed, true);
            assert.equal(res.exempt, true);
        }
    });

    it('wires quota into direct upload, chunk init, and HF getUploadUrl without burning quota on 403/400 rejections', async () => {
        const aliceRes = await registerUser({ username: 'alice', ip: '203.0.113.10' });
        const aliceCookie = cookieHeaderFrom(aliceRes);
        const tools = await loadFunction('functions/upload/uploadTools.js', { getDatabase: () => db });

        let writes = 0;
        const mocks = {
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
            moderateContent: async () => 'None',
            endUpload: async () => {},
            resolveUploadExpiry: async () => ({ expiresAt: null }),
            userAuthCheck: async () => true,
            HuggingFaceAPI: class {
                async getLfsUploadInfo() { writes += 1; return { uploadAction: {} }; }
            },
        };
        const uploadRoute = await loadFunction('functions/upload/index.js', mocks);
        const chunkUpload = await loadFunction('functions/upload/chunkUpload.js', mocks);
        const hfUrl = await loadFunction('functions/upload/huggingface/getUploadUrl.js', mocks);

        const ctx = (url, body, headers = {}) => ({
            request: new Request(url, { method: 'POST', body, headers }),
            url: new URL(url),
            env: { img_r2: { async put() { writes += 1; } } },
            waitUntil() {},
            securityConfig: config,
            uploadConfig: { cfr2: { channels: [{ name: 'mock' }] } },
        });

        // Guest 403 rejection targeting alice's folder must NOT burn guest quota
        const forbidden = await uploadRoute.onRequest(
            ctx('https://test/upload?uploadChannel=cfr2&uploadFolder=users/alice', makeForm(), { 'cf-connecting-ip': '198.51.100.77' })
        );
        assert.equal(forbidden.status, 403);

        // Next valid guest upload succeeds (proving 403 did not burn quota), then immediate 2nd returns 429
        const guestOk = await uploadRoute.onRequest(
            ctx('https://test/upload?uploadChannel=cfr2&uploadFolder=shared', makeForm(), { 'cf-connecting-ip': '198.51.100.77' })
        );
        assert.equal(guestOk.status, 200);
        const guest429 = await uploadRoute.onRequest(
            ctx('https://test/upload?uploadChannel=cfr2&uploadFolder=shared', makeForm(), { 'cf-connecting-ip': '198.51.100.77' })
        );
        assert.equal(guest429.status, 429);
        assert.ok(Number(guest429.headers.get('Retry-After')) > 0);

        // Chunk init and HF getUploadUrl respect same guest IP cooldown (429)
        const initForm = new FormData();
        initForm.append('originalFileName', 'big.png');
        initForm.append('originalFileType', 'image/png');
        initForm.append('totalChunks', '2');
        const chunk429 = await chunkUpload.initializeChunkedUpload(
            ctx('https://test/upload?initChunked=true&uploadChannel=cfr2', initForm, { 'cf-connecting-ip': '198.51.100.77' })
        );
        assert.equal(chunk429.status, 429);

        const hf429 = await hfUrl.onRequestPost(
            ctx(
                'https://test/upload/huggingface/getUploadUrl',
                JSON.stringify({ fileSize: 100, fileName: 'a.bin', sha256: 'abc', fileSample: 'xyz' }),
                { 'cf-connecting-ip': '198.51.100.77', 'Content-Type': 'application/json' }
            )
        );
        assert.equal(hf429.status, 429);
        assert.equal(writes, 1);

        // /api/uploadQuota, /api/auth/sessionCheck, and /api/user/me report accurate live state
        const meBody = await (await userMeApi.onRequest({
            request: new Request('https://test/api/user/me'),
            env: {},
            data: { user: { username: 'alice', homeDir: 'users/alice' } },
        })).json();
        assert.equal(meBody.user.vip.tier, 'VIP0');
        assert.equal(meBody.uploadQuota.maxFiles, 15);
        assert.equal(meBody.uploadQuota.remaining, 15);

        const quotaBody = await (await quotaApi.onRequestGet({
            request: new Request('https://test/api/uploadQuota', { headers: { Cookie: aliceCookie } }),
            env: {},
        })).json();
        assert.equal(quotaBody.tier, 'VIP0');
        assert.equal(quotaBody.remaining, 15);

        const checkBody = await (await sessionCheckApi.onRequestGet({
            request: new Request('https://test/api/auth/sessionCheck', { headers: { Cookie: aliceCookie } }),
            env: {},
        })).json();
        assert.equal(checkBody.registrationMode, 'open');
        assert.equal(checkBody.user.vip.tier, 'VIP0');
        assert.equal(checkBody.uploadQuota.maxFiles, 15);
    });

    it('blocks concurrent burst uploads from the same guest IP (6 simultaneous -> 1 allowed, 5 return 429)', async () => {
        const guest = { isAdmin: false, username: '', homeDir: '' };
        const t0 = 2_000_000;
        const slowDb = {
            store: new Map(),
            async get(k) {
                await new Promise(r => setTimeout(r, 15));
                return this.store.get(k) ?? null;
            },
            async put(k, v) {
                await new Promise(r => setTimeout(r, 15));
                this.store.set(k, v);
            },
        };

        const results = await Promise.all(
            Array.from({ length: 6 }, () =>
                checkAndConsumeUploadQuota({
                    db: slowDb,
                    actor: guest,
                    uploadIp: '198.51.100.99',
                    now: t0,
                })
            )
        );
        const allowed = results.filter(r => r.allowed);
        const blocked = results.filter(r => !r.allowed);
        assert.equal(allowed.length, 1);
        assert.equal(blocked.length, 5);
        for (const item of blocked) {
            assert.equal(item.status, 429);
            assert.equal(item.code, 'UPLOAD_COOLDOWN');
            assert.equal(item.retryAfterSec, 30);
        }
    });

    it('enforces cooldown during KV eventual-consistency stale reads via isolate memory cache', async () => {
        const guest = { isAdmin: false, username: '', homeDir: '' };
        const t0 = 3_000_000;
        const staleKvDb = {
            async get() {
                // Simulate Cloudflare KV returning stale null right after put()
                return null;
            },
            async put() {
                // Accepted asynchronously but not yet visible to get()
            },
        };

        const first = await checkAndConsumeUploadQuota({
            db: staleKvDb,
            actor: guest,
            uploadIp: '198.51.100.88',
            now: t0,
        });
        assert.equal(first.allowed, true);
        assert.equal(first.remaining, 0);

        const second = await checkAndConsumeUploadQuota({
            db: staleKvDb,
            actor: guest,
            uploadIp: '198.51.100.88',
            now: t0 + 2_000,
        });
        assert.equal(second.allowed, false);
        assert.equal(second.status, 429);
        assert.equal(second.code, 'UPLOAD_COOLDOWN');
        assert.equal(second.retryAfterSec, 28);

        const status = await getUploadQuotaStatus({
            db: staleKvDb,
            actor: guest,
            uploadIp: '198.51.100.88',
            now: t0 + 2_000,
        });
        assert.equal(status.remaining, 0);
        assert.ok(status.retryAfterSec > 0);
    });
});
