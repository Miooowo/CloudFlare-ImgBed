import assert from 'node:assert/strict';
import {
    OAUTH_BIND_COOKIE,
    OAUTH_STATE_COOKIE,
    buildOAuthRedirectUri,
    buildProviderAuthorizeUrl,
    createSignedOAuthBindToken,
    createSignedOAuthState,
    getOAuthProviderConfig,
    handleOAuthBindComplete,
    handleOAuthCallback,
    listOAuthProvidersStatus,
    sanitizeReturnTo,
    verifySignedOAuthBindToken,
    verifySignedOAuthState,
} from '../functions/utils/auth/oauth.js';
import {
    buildOAuthUsernameCandidate,
    findUserByOAuth,
    listPublicOAuthProviders,
    readUserRegistry,
    toPublicUserInfo,
    validateNewUsername,
    writeUserRegistry,
} from '../functions/utils/auth/userSpace.js';
import { sqliteDatabase } from './helpers/database.js';

describe('oauth helpers and user binding', () => {
    const sampleEnv = {
        DISCORD_CLIENT_ID: 'disc_id',
        DISCORD_CLIENT_SECRET: 'disc_secret',
        GOOGLE_CLIENT_ID: 'goog_id',
        GOOGLE_CLIENT_SECRET: 'goog_secret',
        GITHUB_CLIENT_ID: 'gh_id',
        GITHUB_CLIENT_SECRET: 'gh_secret',
    };

    it('detects configured providers without exposing secrets', () => {
        const list = listOAuthProvidersStatus({ GITHUB_CLIENT_ID: 'only_id' });
        assert.deepEqual(list, [
            { id: 'discord', name: 'Discord', enabled: false },
            { id: 'google', name: 'Google', enabled: false },
            { id: 'github', name: 'GitHub', enabled: false },
        ]);

        const full = listOAuthProvidersStatus(sampleEnv);
        assert.equal(full.every(p => p.enabled), true);
        assert.equal('clientSecret' in full[0], false);
    });

    it('builds safe redirect URIs and authorize URLs', () => {
        const req = new Request('https://imgbed.example.com/api/auth/oauth/github');
        assert.equal(
            buildOAuthRedirectUri(sampleEnv, req, 'github'),
            'https://imgbed.example.com/api/auth/oauth/github/callback'
        );
        assert.equal(
            buildOAuthRedirectUri({ ...sampleEnv, OAUTH_CALLBACK_BASE_URL: 'https://custom.example.com/' }, req, 'discord'),
            'https://custom.example.com/api/auth/oauth/discord/callback'
        );

        assert.equal(sanitizeReturnTo('/my-files'), '/my-files');
        assert.equal(sanitizeReturnTo('https://evil.com'), '/my-files');
        assert.equal(sanitizeReturnTo('//evil.com'), '/my-files');
        assert.equal(sanitizeReturnTo('/\\evil'), '/my-files');

        const googleCfg = getOAuthProviderConfig(sampleEnv, 'google');
        const url = new URL(buildProviderAuthorizeUrl(googleCfg, 'https://imgbed.example.com/api/auth/oauth/google/callback', 'nonce123'));
        assert.equal(url.origin, 'https://accounts.google.com');
        assert.equal(url.searchParams.get('client_id'), 'goog_id');
        assert.equal(url.searchParams.get('state'), 'nonce123');
        assert.equal(url.searchParams.get('prompt'), 'select_account');
    });

    it('signs and verifies OAuth state cookies and rejects tampering or wrong provider', async () => {
        const discCfg = getOAuthProviderConfig(sampleEnv, 'discord');
        const ghCfg = getOAuthProviderConfig(sampleEnv, 'github');
        const { nonce, cookieValue } = await createSignedOAuthState(discCfg, {
            provider: 'discord',
            mode: 'login',
            inviteCode: 'ABCD2345',
            returnTo: '/my-files',
        });

        const ok = await verifySignedOAuthState(discCfg, cookieValue, nonce);
        assert.equal(ok.ok, true);
        assert.equal(ok.state.inviteCode, 'ABCD2345');

        const wrongNonce = await verifySignedOAuthState(discCfg, cookieValue, 'wrong');
        assert.equal(wrongNonce.ok, false);

        const wrongProvider = await verifySignedOAuthState(ghCfg, cookieValue, nonce);
        assert.equal(wrongProvider.ok, false);

        const stateParts = cookieValue.split('.');
        const tampered = `${stateParts[0]}.${stateParts[1]}.${stateParts[2][0] === 'A' ? 'B' : 'A'}${stateParts[2].slice(1)}`;
        const badSig = await verifySignedOAuthState(discCfg, tampered, nonce);
        assert.equal(badSig.ok, false);
    });

    it('signs and verifies OAuth bind pending tokens and rejects tampering or wrong secret', async () => {
        const discCfg = getOAuthProviderConfig(sampleEnv, 'discord');
        const token = await createSignedOAuthBindToken(discCfg, {
            provider: 'discord',
            bindUsername: 'clockcycas',
            identity: {
                id: '999001',
                username: 'cycas',
                displayName: 'Cycas',
                email: 'cycas@example.com',
                avatar: '',
                linkedAt: Date.now(),
            },
        });

        const ok = await verifySignedOAuthBindToken(sampleEnv, token);
        assert.equal(ok.ok, true);
        assert.equal(ok.pending.bindUsername, 'clockcycas');
        assert.equal(ok.pending.identity.id, '999001');

        const wrongSecret = await verifySignedOAuthBindToken({ ...sampleEnv, DISCORD_CLIENT_SECRET: 'other' }, token);
        assert.equal(wrongSecret.ok, false);

        const bindParts = token.split('.');
        const tampered = `${bindParts[0]}.${bindParts[1]}.${bindParts[2][0] === 'A' ? 'B' : 'A'}${bindParts[2].slice(1)}`;
        const badSig = await verifySignedOAuthBindToken(sampleEnv, tampered);
        assert.equal(badSig.ok, false);
    });

    it('completes bind across SameSite=Strict cross-site callback via pending cookie', async () => {
        const { sqlite, db } = await sqliteDatabase();
        const env = { ...sampleEnv, img_d1: sqlite };
        await writeUserRegistry(db, {
            version: 1,
            settings: { registrationMode: 'open', adminInviteCode: '', maxRegistrationsPerIpPerDay: 3 },
            users: {
                alice: {
                    username: 'alice',
                    displayName: 'Alice',
                    passwordHash: 'hash',
                    homeDir: 'users/alice',
                    enabled: true,
                    createdAt: 1000,
                    updatedAt: 1000,
                },
                bob: {
                    username: 'bob',
                    displayName: 'Bob',
                    passwordHash: 'hash',
                    homeDir: 'users/bob',
                    enabled: true,
                    createdAt: 1000,
                    updatedAt: 1000,
                },
            },
        });

        const discCfg = getOAuthProviderConfig(env, 'discord');
        const { nonce, cookieValue: stateCookie } = await createSignedOAuthState(discCfg, {
            provider: 'discord',
            mode: 'bind',
            bindUsername: 'alice',
            returnTo: '/my-files',
        });

        const originalFetch = globalThis.fetch;
        globalThis.fetch = async (input) => {
            const url = String(input);
            if (url.includes('discord.com/api/oauth2/token')) {
                return new Response(JSON.stringify({ access_token: 'tok_123' }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            if (url.includes('discord.com/api/users/@me')) {
                return new Response(JSON.stringify({
                    id: '123456789',
                    username: 'alice_dc',
                    global_name: 'Alice DC',
                    email: 'alice@example.com',
                    verified: true,
                    avatar: 'av1',
                }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            throw new Error(`Unexpected fetch URL: ${url}`);
        };

        try {
            // Simulate cross-site Discord callback WITHOUT user_session (SameSite=Strict)
            const callbackReq = new Request(
                `https://test.cycasimg.xyz/api/auth/oauth/discord/callback?code=code_ok&state=${encodeURIComponent(nonce)}`,
                { headers: { Cookie: `${OAUTH_STATE_COOKIE}=${stateCookie}` } }
            );
            const cbRes = await handleOAuthCallback({ request: callbackReq, env }, 'discord');
            assert.equal(cbRes.status, 302);
            assert.equal(cbRes.headers.get('Location'), '/my-files?oauth_bind_complete=1');

            const setCookies = cbRes.headers.getSetCookie();
            const pendingHeader = setCookies.find(c => c.startsWith(`${OAUTH_BIND_COOKIE}=`));
            assert.ok(pendingHeader, 'expected oauth_bind_pending cookie');
            assert.match(pendingHeader, /SameSite=Strict/);
            assert.ok(setCookies.some(c => c.startsWith(`${OAUTH_STATE_COOKIE}=; Max-Age=0`)));

            const pendingVal = pendingHeader.split(';')[0].slice(`${OAUTH_BIND_COOKIE}=`.length);

            // Wrong logged-in account is rejected with 403 and clears pending cookie
            const mismatchRes = await handleOAuthBindComplete({
                request: new Request('https://test.cycasimg.xyz/api/user/oauth/bind-complete', {
                    method: 'POST',
                    headers: { Cookie: `${OAUTH_BIND_COOKIE}=${pendingVal}` },
                }),
                env,
                data: { user: { username: 'bob' } },
            });
            assert.equal(mismatchRes.status, 403);
            assert.match(mismatchRes.headers.get('Set-Cookie') || '', /Max-Age=0/);

            // Matching account succeeds and persists binding
            const okRes = await handleOAuthBindComplete({
                request: new Request('https://test.cycasimg.xyz/api/user/oauth/bind-complete', {
                    method: 'POST',
                    headers: { Cookie: `${OAUTH_BIND_COOKIE}=${pendingVal}` },
                }),
                env,
                data: { user: { username: 'alice' } },
            });
            assert.equal(okRes.status, 200);
            assert.match(okRes.headers.get('Set-Cookie') || '', /Max-Age=0/);
            const okBody = await okRes.json();
            assert.equal(okBody.success, true);
            assert.equal(okBody.user.oauthProviders[0].provider, 'discord');
            assert.equal(okBody.user.oauthProviders[0].username, 'alice_dc');

            const persisted = await readUserRegistry(db);
            assert.equal(persisted.users.alice.oauth.discord.id, '123456789');

            // Another user trying to bind the same Discord ID fails with 409
            const bobPending = await createSignedOAuthBindToken(discCfg, {
                provider: 'discord',
                bindUsername: 'bob',
                identity: {
                    id: '123456789',
                    username: 'alice_dc',
                    displayName: 'Alice DC',
                    email: '',
                    avatar: '',
                    linkedAt: Date.now(),
                },
            });
            const conflictRes = await handleOAuthBindComplete({
                request: new Request('https://test.cycasimg.xyz/api/user/oauth/bind-complete', {
                    method: 'POST',
                    headers: { Cookie: `${OAUTH_BIND_COOKIE}=${bobPending}` },
                }),
                env,
                data: { user: { username: 'bob' } },
            });
            assert.equal(conflictRes.status, 409);
        } finally {
            globalThis.fetch = originalFetch;
            sqlite.close?.();
        }
    });

    it('generates valid unique usernames from OAuth handles', () => {
        const taken = { alice: { username: 'alice' }, alice_2: { username: 'alice_2' } };
        const c1 = buildOAuthUsernameCandidate('Alice', taken, 'github');
        assert.equal(c1, 'alice_3');
        assert.equal(validateNewUsername(c1).ok, true);

        const c2 = buildOAuthUsernameCandidate('..--very.long.provider.handle.name!!', {}, 'discord');
        assert.equal(validateNewUsername(c2).ok, true);

        const c3 = buildOAuthUsernameCandidate('admin', {}, 'google');
        assert.equal(validateNewUsername(c3).ok, true);
        assert.notEqual(c3, 'admin');

        const c4 = buildOAuthUsernameCandidate('a', {}, 'github');
        assert.equal(validateNewUsername(c4).ok, true);
    });

    it('finds users by OAuth identity and redacts email in public user info', () => {
        const user = {
            username: 'alice',
            displayName: 'Alice',
            passwordHash: '',
            homeDir: 'users/alice',
            enabled: true,
            createdAt: 1000,
            updatedAt: 2000,
            oauth: {
                github: {
                    id: '42',
                    username: 'alice-gh',
                    displayName: 'Alice GH',
                    email: 'secret@example.com',
                    linkedAt: 1500,
                },
            },
        };
        const registry = { version: 1, settings: { registrationMode: 'open', adminInviteCode: '', maxRegistrationsPerIpPerDay: 3 }, users: { alice: user } };
        assert.equal(findUserByOAuth(registry, 'github', '42'), user);
        assert.equal(findUserByOAuth(registry, 'discord', '42'), null);

        const providers = listPublicOAuthProviders(user);
        assert.equal(providers.length, 1);
        assert.equal(providers[0].provider, 'github');
        assert.equal('email' in providers[0], false);

        const pub = toPublicUserInfo(user);
        assert.equal(pub.hasPassword, false);
        assert.equal(pub.oauthProviders.length, 1);
        assert.equal(JSON.stringify(pub).includes('secret@example.com'), false);
    });
});
