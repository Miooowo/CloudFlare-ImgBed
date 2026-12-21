import assert from 'node:assert/strict';
import {
    buildOAuthRedirectUri,
    buildProviderAuthorizeUrl,
    createSignedOAuthState,
    getOAuthProviderConfig,
    listOAuthProvidersStatus,
    sanitizeReturnTo,
    verifySignedOAuthState,
} from '../functions/utils/auth/oauth.js';
import {
    buildOAuthUsernameCandidate,
    findUserByOAuth,
    listPublicOAuthProviders,
    toPublicUserInfo,
    validateNewUsername,
} from '../functions/utils/auth/userSpace.js';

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

        const tampered = `${cookieValue.slice(0, -1)}${cookieValue.endsWith('A') ? 'B' : 'A'}`;
        const badSig = await verifySignedOAuthState(discCfg, tampered, nonce);
        assert.equal(badSig.ok, false);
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
