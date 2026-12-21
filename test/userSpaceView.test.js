import assert from 'node:assert/strict';
import {
    isMyFilesPath,
    isAdminUsersPath,
    isUserLoginPath,
    isUserRegisterPath,
    validateUsernameInput,
    validatePasswordInput,
    formatVipSummary,
    formatCooldownLabel,
    validateBatchSelectionCount,
    resolveUserTargetFolder,
    buildUserUploadUrl,
    isProtectedFolderWarning,
    hasActiveBlockingOverlay,
    shouldAutoApplyUserFolder,
    buildFolderBreadcrumbs,
    sortUserFiles,
    formatLinkByMode,
    splitRenameTarget,
    validateRenameFilename,
} from '../frontend-dist/js/user-space.js';

describe('user-space frontend helpers', () => {
    it('recognizes overlay routes accurately', () => {
        assert.equal(isMyFilesPath('/my-files'), true);
        assert.equal(isMyFilesPath('/my-files/'), true);
        assert.equal(isMyFilesPath('/admin-users'), false);
        assert.equal(isAdminUsersPath('/admin-users'), true);
        assert.equal(isAdminUsersPath('/admin-users/'), true);
        assert.equal(isUserLoginPath('/user-login'), true);
        assert.equal(isUserLoginPath('/login'), false);
        assert.equal(isUserRegisterPath('/user-register'), true);
        assert.equal(isUserRegisterPath('/user-register/'), true);
        assert.equal(isUserRegisterPath('/user-login'), false);
    });

    it('validates usernames and passwords matching backend rules', () => {
        assert.match(validateUsernameInput('ab') || '', /3/);
        assert.match(validateUsernameInput('a'.repeat(17)) || '', /16/);
        assert.match(validateUsernameInput('-alice') || '', /-/);
        assert.match(validateUsernameInput('.alice') || '', /\./);
        assert.match(validateUsernameInput('al..ce') || '', /\.\./);
        assert.equal(validateUsernameInput('alice.wu'), null);
        assert.equal(validateUsernameInput('user-01_a'), null);

        assert.match(validatePasswordInput('Abc1234', 'alice') || '', /8/);
        assert.match(validatePasswordInput('OnlyLetters', 'alice') || '', /字母.*数字/);
        assert.match(validatePasswordInput('12345678', 'alice') || '', /字母.*数字/);
        assert.match(validatePasswordInput('myAlice99', 'alice') || '', /用户名/);
        assert.equal(validatePasswordInput('Str0ngPass!', 'alice'), null);
    });

    it('formats VIP summaries, cooldown labels, and validates batch selection counts', () => {
        assert.match(formatVipSummary({ tier: 'VIP1', maxFiles: 20, cooldownSec: 10, nextTier: 'VIP2', invitesNeeded: 2 }), /VIP1.*20.*10.*2.*VIP2/);
        assert.match(formatVipSummary({ tier: 'VIP3', maxFiles: 30, cooldownSec: 6, nextTier: null, invitesNeeded: 0 }), /已满级/);
        assert.equal(formatCooldownLabel({ exempt: true, tier: 'admin' }), '管理员（无限上传）');
        assert.equal(formatCooldownLabel({ tier: 'guest', maxFiles: 1, remaining: 1, cooldownSec: 30, cooldownUntil: 0 }), '访客 1/1 · 30s');
        assert.equal(formatCooldownLabel({ tier: 'VIP1', maxFiles: 20, remaining: 0, cooldownSec: 10, cooldownUntil: 10_000 }, 2_500), '冷却中 8s');
        assert.equal(validateBatchSelectionCount(15, { tier: 'VIP0', maxFiles: 15, remaining: 15, cooldownUntil: 0 }, 1000), null);
        assert.match(validateBatchSelectionCount(16, { tier: 'VIP0', maxFiles: 15, remaining: 15, cooldownUntil: 0 }, 1000) || '', /15.*16/);
        assert.match(validateBatchSelectionCount(1, { tier: 'guest', maxFiles: 1, remaining: 0, cooldownUntil: 5000 }, 1000) || '', /4 秒/);
        assert.equal(validateBatchSelectionCount(100, { exempt: true, tier: 'admin' }, 1000), null);
    });

    it('resolves user target folders safely inside homeDir', () => {
        assert.equal(resolveUserTargetFolder('users/alice'), 'users/alice');
        assert.equal(resolveUserTargetFolder('users/alice/', 'photos/2026'), 'users/alice/photos/2026');
        assert.equal(resolveUserTargetFolder('users/alice', 'users/alice/docs'), 'users/alice/docs');
        assert.equal(resolveUserTargetFolder('users/alice', '../bob'), 'users/alice/bob');
    });

    it('builds user upload URLs propagating default upload channel config', () => {
        assert.equal(buildUserUploadUrl('users/alice'), '/upload?uploadFolder=users%2Falice');
        assert.equal(
            buildUserUploadUrl('users/alice', { defaultUploadChannel: 'cfr2' }),
            '/upload?uploadFolder=users%2Falice&uploadChannel=cfr2'
        );
        assert.equal(
            buildUserUploadUrl('users/alice', { defaultUploadChannel: 's3', defaultChannelName: 'S3_1' }),
            '/upload?uploadFolder=users%2Falice&uploadChannel=s3&channelName=S3_1'
        );
    });

    it('warns when targeting another users exclusive folder but allows own folder and admins', () => {
        const users = [
            { username: 'alice', homeDir: 'users/alice' },
            { username: 'bob', homeDir: 'users/bob' },
        ];
        assert.equal(isProtectedFolderWarning('users/alice', { username: 'alice', homeDir: 'users/alice' }, users), null);
        assert.equal(isProtectedFolderWarning('users/alice', { isAdmin: true }, users), null);
        assert.equal(isProtectedFolderWarning('shared', { username: 'bob', homeDir: 'users/bob' }, users), null);
        assert.equal(isProtectedFolderWarning('users/alice2', { username: 'bob', homeDir: 'users/bob' }, users), null);
        assert.match(
            isProtectedFolderWarning('users/alice/sub', { username: 'bob', homeDir: 'users/bob' }, users) || '',
            /alice/
        );
    });

    it('detects active blocking native overlays and ignores hidden ones', () => {
        const makeRoot = (nodes) => ({ querySelectorAll: () => nodes });
        assert.equal(hasActiveBlockingOverlay(null), false);
        assert.equal(hasActiveBlockingOverlay(makeRoot([])), false);
        assert.equal(hasActiveBlockingOverlay(makeRoot([{ style: { display: 'none' }, offsetWidth: 400, offsetHeight: 400 }])), false);
        assert.equal(hasActiveBlockingOverlay(makeRoot([{ style: { visibility: 'hidden' }, offsetWidth: 400, offsetHeight: 400 }])), false);
        assert.equal(hasActiveBlockingOverlay(makeRoot([{ style: { opacity: '0' }, offsetWidth: 400, offsetHeight: 400 }])), false);
        assert.equal(hasActiveBlockingOverlay(makeRoot([{ getAttribute: () => 'true', offsetWidth: 400, offsetHeight: 400 }])), false);
        assert.equal(hasActiveBlockingOverlay(makeRoot([{ offsetWidth: 0, offsetHeight: 0 }])), false);
        assert.equal(hasActiveBlockingOverlay(makeRoot([{ style: { display: 'block' }, offsetWidth: 360, offsetHeight: 420 }])), true);
    });

    it('decides when to auto-apply user exclusive upload folder on homepage', () => {
        assert.equal(shouldAutoApplyUserFolder({ currentValue: '', homeDir: '' }), false);
        assert.equal(shouldAutoApplyUserFolder({ currentValue: '', homeDir: 'users/alice', alreadySyncedForUser: true }), true);
        assert.equal(shouldAutoApplyUserFolder({ currentValue: 'public', homeDir: 'users/alice', defaultUploadFolder: 'public', alreadySyncedForUser: false }), true);
        assert.equal(shouldAutoApplyUserFolder({ currentValue: 'guest_tmp', homeDir: 'users/alice', alreadySyncedForUser: false }), true);
        assert.equal(shouldAutoApplyUserFolder({ currentValue: 'users/alice', homeDir: 'users/alice', alreadySyncedForUser: false }), false);
        assert.equal(shouldAutoApplyUserFolder({ currentValue: '/users/alice/sub', homeDir: 'users/alice', alreadySyncedForUser: false }), false);
        assert.equal(shouldAutoApplyUserFolder({ currentValue: 'shared', homeDir: 'users/alice', defaultUploadFolder: 'public', alreadySyncedForUser: true }), false);
        assert.equal(shouldAutoApplyUserFolder({ currentValue: 'users/bob', homeDir: 'users/alice', alreadySyncedForUser: true }), true);
        assert.equal(shouldAutoApplyUserFolder({ currentValue: 'public', homeDir: 'users/alice', defaultUploadFolder: 'public', alreadySyncedForUser: true }), true);
        assert.equal(shouldAutoApplyUserFolder({ currentValue: '/public', homeDir: 'users/alice', defaultUploadFolder: 'public', alreadySyncedForUser: true }), true);
    });

    it('builds breadcrumbs, sorts user files, and formats share links', () => {
        assert.deepEqual(buildFolderBreadcrumbs('users/alice', 'users/alice/photos/2026'), [
            { label: '我的根目录', path: 'users/alice' },
            { label: 'photos', path: 'users/alice/photos' },
            { label: '2026', path: 'users/alice/photos/2026' },
        ]);
        const sample = [
            { name: 'users/alice/b.png', metadata: { FileName: 'b.png', FileSize: '2.5', TimeStamp: 100 } },
            { name: 'users/alice/a.png', metadata: { FileName: 'a.png', FileSize: '0.5', TimeStamp: 300 } },
        ];
        assert.equal(sortUserFiles(sample, 'newest')[0].name, 'users/alice/a.png');
        assert.equal(sortUserFiles(sample, 'oldest')[0].name, 'users/alice/b.png');
        assert.equal(sortUserFiles(sample, 'name_asc')[0].name, 'users/alice/a.png');
        assert.equal(sortUserFiles(sample, 'size_desc')[0].name, 'users/alice/b.png');
        assert.equal(sortUserFiles(sample, 'size_asc')[0].name, 'users/alice/a.png');

        assert.equal(formatLinkByMode('https://x.com/a.png', 'a.png', 'url'), 'https://x.com/a.png');
        assert.equal(formatLinkByMode('https://x.com/a.png', 'a.png', 'md'), '![a.png](https://x.com/a.png)');
        assert.equal(formatLinkByMode('https://x.com/a.png', 'a"b.png', 'html'), '<img src="https://x.com/a.png" alt="a&quot;b.png" />');
        assert.equal(formatLinkByMode('https://x.com/a.png', 'a.png', 'bbcode'), '[img]https://x.com/a.png[/img]');
    });

    it('splits rename targets and validates new filenames safely', () => {
        assert.deepEqual(splitRenameTarget('users/alice/photos/tWVtbDD3.jpg'), {
            dirPrefix: 'users/alice/photos/',
            fileName: 'tWVtbDD3.jpg',
            stem: 'tWVtbDD3',
            ext: '.jpg',
        });
        assert.deepEqual(splitRenameTarget('users/alice/.hidden'), {
            dirPrefix: 'users/alice/',
            fileName: '.hidden',
            stem: '.hidden',
            ext: '',
        });
        assert.deepEqual(splitRenameTarget('plainfile'), {
            dirPrefix: '',
            fileName: 'plainfile',
            stem: 'plainfile',
            ext: '',
        });

        assert.match(validateRenameFilename('') || '', /不能为空/);
        assert.match(validateRenameFilename('a/b') || '', /\//);
        assert.match(validateRenameFilename('a\\b') || '', /\\/);
        assert.match(validateRenameFilename('..') || '', /\.\./);
        assert.equal(validateRenameFilename('my_photo-01'), null);
    });
});
