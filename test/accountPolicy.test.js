import assert from 'node:assert/strict';
import { loadFunction, memoryDatabase } from './helpers/loadFunction.js';
import * as passwords from '../functions/utils/auth/passwordHash.js';
import * as sessionConfig from '../functions/utils/auth/sessionConfig.js';
import {
    readUserRegistry,
    validateNewUsername,
    validatePasswordPolicy,
    writeUserRegistry,
    buildDefaultHomeDir,
    assertUserOwnsPath,
} from '../functions/utils/auth/userSpace.js';

function cookieFrom(response) {
    return (response.headers.get('Set-Cookie') || '').split(';')[0];
}

describe('username/password policy and 6-password history', () => {
    let db, config, sessions, usersApi, registerApi, loginApi, userPwdApi, sessionCheckApi, userMeApi;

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
        usersApi = await loadFunction('functions/api/manage/users.js', { ...deps, ...sessions });
        registerApi = await loadFunction('functions/api/auth/register.js', { ...deps, ...sessions });
        loginApi = await loadFunction('functions/api/auth/login.js', { ...deps, ...sessions });
        userPwdApi = await loadFunction('functions/api/user/password.js', { ...deps, ...sessions });
        sessionCheckApi = await loadFunction('functions/api/auth/sessionCheck.js', { ...deps, ...sessions });
        userMeApi = await loadFunction('functions/api/user/me.js', deps);
    });

    it('enforces 3-16 char username rules, allows _ . -, forbids leading - or ., trailing ., and ..', () => {
        const invalid = [
            ['ab', '不能少于 3 个字符'],
            ['a'.repeat(17), '不能超过 16 个字符'],
            ['-alice', '连字符 (-) 开头'],
            ['.alice', '点号 (.) 开头'],
            ['alice.', '点号 (.) 结尾'],
            ['al..ce', '连续点号 (..)'],
            ['alice@1', '仅支持字母、数字及特殊字符'],
            ['alice!1', '仅支持字母、数字及特殊字符'],
            ['ali ce', '仅支持字母、数字及特殊字符'],
            ['admin', '系统保留名称'],
        ];
        for (const [name, msg] of invalid) {
            const res = validateNewUsername(name);
            assert.equal(res.ok, false, `Expected "${name}" to be rejected`);
            assert.ok(res.error.includes(msg), `Expected "${res.error}" to include "${msg}"`);
        }

        const valid = [
            ['a_1', 'a_1'],
            ['alice.wu', 'alice.wu'],
            ['user-01_a.b', 'user-01_a.b'],
            ['_valid_user', '_valid_user'],
            ['Alice.Test', 'alice.test'],
            ['a'.repeat(16), 'a'.repeat(16)],
        ];
        for (const [raw, expected] of valid) {
            const res = validateNewUsername(raw);
            assert.equal(res.ok, true, `Expected "${raw}" to be accepted`);
            assert.equal(res.username, expected);
            const home = buildDefaultHomeDir(expected);
            assert.equal(home, `users/${expected}`);
            assert.equal(assertUserOwnsPath({ username: expected, homeDir: home }, `${home}/img.png`).ok, true);
        }
    });

    it('rejects weak passwords or passwords containing the username (case-insensitive)', () => {
        assert.equal(validatePasswordPolicy('Abc1234', 'alice').ok, false);       // 7 chars
        assert.equal(validatePasswordPolicy('OnlyLetters', 'alice').ok, false);   // no digit
        assert.equal(validatePasswordPolicy('12345678', 'alice').ok, false);      // no letter
        assert.equal(validatePasswordPolicy('myAlice99', 'alice').ok, false);     // contains username (mixed case)
        assert.equal(validatePasswordPolicy('ALICE_1234', 'alice').ok, false);    // contains username (upper)
        assert.equal(validatePasswordPolicy('Strong99!', 'alice').ok, true);
        assert.equal(validatePasswordPolicy('Passw0rd#', 'alice.wu').ok, true);
    });

    it('allows legacy 2-char username to keep logging in while blocking new 2-char registrations', async () => {
        const reg = await readUserRegistry(db);
        reg.users.ab = {
            username: 'ab',
            displayName: 'ab',
            passwordHash: await passwords.hashPassword('Str0ngPass1'),
            homeDir: 'users/ab',
            enabled: true,
            createdAt: Date.now(),
            updatedAt: Date.now(),
        };
        await writeUserRegistry(db, reg);

        const loginRes = await loginApi.onRequestPost({
            request: new Request('https://test/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: 'ab', password: 'Str0ngPass1' }),
            }),
            env: {},
        });
        assert.equal(loginRes.status, 200);

        const newReg = await registerApi.onRequestPost({
            request: new Request('https://test/api/auth/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.9' },
                body: JSON.stringify({ username: 'xy', password: 'Str0ngPass1' }),
            }),
            env: {},
        });
        assert.equal(newReg.status, 400);
    });

    it('blocks reusing any of the last 6 passwords across self-service and admin changes, rotates sessions, and never leaks history', async function () {
        this.timeout(15000);

        const pwds = [
            'FirstPwd1!',
            'SecondPwd2!',
            'ThirdPwd3!',
            'FourthPwd4!',
            'FifthPwd5!',
            'SixthPwd6!',
            'SeventhPwd7!',
        ];

        const regRes = await registerApi.onRequestPost({
            request: new Request('https://test/api/auth/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.42' },
                body: JSON.stringify({ username: 'alice.wu', password: pwds[0] }),
            }),
            env: {},
        });
        assert.equal(regRes.status, 201);
        const regBody = await regRes.json();
        assert.equal(regBody.user.homeDir, 'users/alice.wu');
        assert.equal(regBody.user.passwordHistory, undefined);

        let activeCookie = cookieFrom(regRes);

        const changeSelf = async (currentPassword, newPassword) => {
            return userPwdApi.onRequest({
                request: new Request('https://test/api/user/password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Cookie: activeCookie },
                    body: JSON.stringify({ currentPassword, newPassword }),
                }),
                env: {},
                data: { user: { username: 'alice.wu', homeDir: 'users/alice.wu' } },
            });
        };

        // Wrong current password -> 401
        assert.equal((await changeSelf('WrongPwd9!', pwds[1])).status, 401);

        // Reusing P1 immediately -> 400
        assert.equal((await changeSelf(pwds[0], pwds[0])).status, 400);

        // Rotate through P2..P6 (now history contains P6, P5, P4, P3, P2, P1)
        const oldCookie = activeCookie;
        for (let i = 1; i <= 5; i++) {
            const res = await changeSelf(pwds[i - 1], pwds[i]);
            assert.equal(res.status, 200, `Changing to P${i + 1} should succeed`);
            activeCookie = cookieFrom(res);
        }

        // Old cookie is revoked after password change; new cookie is valid
        const oldCheck = await (await sessionCheckApi.onRequestGet({
            request: new Request('https://test/api/auth/sessionCheck', { headers: { Cookie: oldCookie } }),
            env: {},
        })).json();
        assert.equal(oldCheck.valid, false);
        const newCheck = await (await sessionCheckApi.onRequestGet({
            request: new Request('https://test/api/auth/sessionCheck', { headers: { Cookie: activeCookie } }),
            env: {},
        })).json();
        assert.equal(newCheck.valid, true);
        assert.equal(newCheck.user.passwordHistory, undefined);

        // All 6 recent passwords (P1..P6) are rejected on BOTH self-service and admin PATCH
        for (let i = 0; i <= 5; i++) {
            const selfBlocked = await changeSelf(pwds[5], pwds[i]);
            assert.equal(selfBlocked.status, 400, `Self-service should reject reused P${i + 1}`);
            const adminBlocked = await usersApi.onRequest({
                request: new Request('https://test/api/manage/users', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username: 'alice.wu', password: pwds[i] }),
                }),
                env: {},
            });
            assert.equal(adminBlocked.status, 400, `Admin PATCH should reject reused P${i + 1}`);
        }

        // Rotate to P7 -> history is now [P7, P6, P5, P4, P3, P2]; P1 is allowed again!
        const toP7 = await changeSelf(pwds[5], pwds[6]);
        assert.equal(toP7.status, 200);
        activeCookie = cookieFrom(toP7);

        const stillBlockedP2 = await changeSelf(pwds[6], pwds[1]);
        assert.equal(stillBlockedP2.status, 400);

        const reusedP1Allowed = await changeSelf(pwds[6], pwds[0]);
        assert.equal(reusedP1Allowed.status, 200);

        // Ensure passwordHistory is never leaked in list or me APIs
        const usersList = await (await usersApi.onRequest({
            request: new Request('https://test/api/manage/users'),
            env: {},
        })).json();
        assert.equal(usersList.users[0].passwordHistory, undefined);

        const meBody = await (await userMeApi.onRequest({
            request: new Request('https://test/api/user/me'),
            env: {},
            data: { user: { username: 'alice.wu', homeDir: 'users/alice.wu' } },
        })).json();
        assert.equal(meBody.user.passwordHistory, undefined);
    });
});
