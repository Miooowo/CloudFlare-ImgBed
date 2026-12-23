import assert from 'node:assert/strict';
import { loadFunction } from './helpers/loadFunction.js';
import {
    groupDuplicateFiles,
    normalizeDirectoryParam,
    normalizeFileSizeBytes,
    isImageRecord,
    isUserFolderPath,
} from '../functions/api/manage/dedup/duplicates.js';
import {
    isDashboardPath,
    formatBytes,
    buildDuplicatesApiUrl,
    buildDeleteUrl,
    selectExtraFileIds,
    filterDeletableIds,
    classifyHashResults,
} from '../frontend-dist/js/dup-filter.js';

describe('admin duplicate image filter', () => {
    const sampleFiles = [
        {
            id: 'a/old.png',
            metadata: {
                FileName: 'cat.png',
                FileType: 'image/png',
                FileSizeBytes: 2048,
                Width: 800,
                Height: 600,
                TimeStamp: 1000,
                Channel: 'CloudflareR2',
            },
        },
        {
            id: 'b/copy.png',
            metadata: {
                FileName: 'cat_copy.png',
                FileType: 'image/png',
                FileSizeBytes: 2048,
                Width: 800,
                Height: 600,
                TimeStamp: 2000,
                Channel: 'TelegramNew',
            },
        },
        {
            id: 'users/top.han/dup.png',
            metadata: {
                Directory: 'users/top.han/',
                FileName: 'cat.png',
                FileType: 'image/png',
                FileSizeBytes: 2048,
                Width: 800,
                Height: 600,
                TimeStamp: 2500,
                Channel: 'TelegramNew',
            },
        },
        {
            id: 'user/alice/dup.png',
            metadata: {
                Directory: 'user/alice/',
                FileName: 'cat_user.png',
                FileType: 'image/png',
                FileSizeBytes: 2048,
                Width: 800,
                Height: 600,
                TimeStamp: 2600,
            },
        },
        {
            id: 'c/same-name.png',
            metadata: {
                FileName: 'CAT.png',
                FileType: 'image/png',
                FileSizeBytes: 4096,
                Width: 1024,
                Height: 768,
                TimeStamp: 3000,
            },
        },
        {
            id: 'docs/report.pdf',
            metadata: {
                FileName: 'report.pdf',
                FileType: 'application/pdf',
                FileSizeBytes: 2048,
                TimeStamp: 1500,
            },
        },
        {
            id: 'docs/report2.pdf',
            metadata: {
                FileName: 'report2.pdf',
                FileType: 'application/pdf',
                FileSizeBytes: 2048,
                TimeStamp: 2500,
            },
        },
    ];

    it('excludes users/ and user/ directories by default', () => {
        const smart = groupDuplicateFiles(sampleFiles, { mode: 'smart', scope: 'images' });
        assert.equal(smart.totalFiles, 7);
        assert.equal(smart.scannedFiles, 5);
        assert.equal(smart.excludedUserFiles, 2);
        assert.equal(smart.includeUsers, false);
        assert.equal(smart.imageFiles, 3);
        assert.equal(smart.duplicateGroupCount, 1);
        assert.equal(smart.duplicateFileCount, 2);
        assert.equal(smart.reclaimableBytes, 2048);
        assert.deepEqual(smart.groups[0].files.map((f) => f.id), ['a/old.png', 'b/copy.png']);
        assert.equal(smart.groups[0].keepId, 'a/old.png');

        const included = groupDuplicateFiles(sampleFiles, { mode: 'smart', scope: 'images', includeUsers: true });
        assert.equal(included.excludedUserFiles, 0);
        assert.equal(included.includeUsers, true);
        assert.equal(included.duplicateFileCount, 4);
    });

    it('groups duplicate images in name and size modes while excluding users/', () => {
        const byName = groupDuplicateFiles(sampleFiles, { mode: 'name', scope: 'images' });
        assert.equal(byName.duplicateGroupCount, 1);
        assert.equal(byName.groups[0].reason, 'name');
        assert.deepEqual(byName.groups[0].files.map((f) => f.id), ['a/old.png', 'c/same-name.png']);

        const bySizeAll = groupDuplicateFiles(sampleFiles, { mode: 'size', scope: 'all' });
        assert.equal(bySizeAll.duplicateGroupCount, 1);
        assert.equal(bySizeAll.duplicateFileCount, 4);
    });

    it('normalizes metadata and user path helpers safely', () => {
        assert.equal(normalizeDirectoryParam('..\\photos\\'), '_/photos/');
        assert.equal(normalizeDirectoryParam('/sub/dir'), 'sub/dir/');
        assert.equal(normalizeDirectoryParam(''), '');
        assert.equal(isUserFolderPath('users/top.han/a.png'), true);
        assert.equal(isUserFolderPath('/USERS/a.png'), true);
        assert.equal(isUserFolderPath('user/alice/a.png'), true);
        assert.equal(isUserFolderPath('users_backup/a.png'), false);
        assert.equal(isUserFolderPath('gallery/a.png'), false);
        assert.equal(normalizeFileSizeBytes({ FileSizeBytes: 1234.6 }), 1235);
        assert.equal(normalizeFileSizeBytes({ FileSize: '1' }), 1024 * 1024);
        assert.equal(isImageRecord({ id: 'x.webp', metadata: {} }), true);
        assert.equal(isImageRecord({ id: 'x.bin', metadata: { FileType: 'application/octet-stream' } }), false);
    });

    it('handles GET /api/manage/dedup/duplicates and respects includeUsers', async () => {
        const route = await loadFunction('functions/api/manage/dedup/duplicates.js', {
            readIndex: async (_ctx, opts) => {
                assert.equal(opts.count, -1);
                assert.equal(opts.includeSubdirFiles, true);
                return { success: true, files: sampleFiles, indexLastUpdated: 9999 };
            },
        });

        const postRes = await route.onRequest({
            request: new Request('https://test/api/manage/dedup/duplicates', { method: 'POST' }),
        });
        assert.equal(postRes.status, 405);

        const defaultRes = await route.onRequest({
            request: new Request('https://test/api/manage/dedup/duplicates?mode=smart&scope=images'),
        });
        assert.equal(defaultRes.status, 200);
        const defaultBody = await defaultRes.json();
        assert.equal(defaultBody.includeUsers, false);
        assert.equal(defaultBody.excludedUserFiles, 2);
        assert.equal(defaultBody.duplicateFileCount, 2);

        const userDirRes = await route.onRequest({
            request: new Request('https://test/api/manage/dedup/duplicates?dir=users/top.han'),
        });
        const userDirBody = await userDirRes.json();
        assert.equal(userDirBody.includeUsers, true);
    });

    it('protects users/ files in frontend selection and deletion helpers', () => {
        assert.equal(isDashboardPath('/dashboard'), true);
        assert.equal(isDashboardPath('/dashboard/list'), true);
        assert.equal(isDashboardPath('/browse'), false);
        assert.equal(formatBytes(0), '0 B');
        assert.equal(formatBytes(2048), '2.00 KB');
        assert.equal(
            buildDuplicatesApiUrl({ mode: 'name', scope: 'all', dir: 'photos', includeUsers: false }),
            '/api/manage/dedup/duplicates?mode=name&scope=all&includeUsers=false&dir=photos'
        );
        assert.equal(
            buildDuplicatesApiUrl({ mode: 'smart', scope: 'images', includeUsers: true }),
            '/api/manage/dedup/duplicates?mode=smart&scope=images&includeUsers=true'
        );
        assert.equal(buildDeleteUrl('dir/我的 图片.png'), '/api/manage/delete/dir/%E6%88%91%E7%9A%84%20%E5%9B%BE%E7%89%87.png');

        const groups = [
            {
                key: 'g1',
                keepId: 'a',
                files: [{ id: 'a' }, { id: 'b' }, { id: 'users/alice/c.png', isUserFolder: true }],
            },
            {
                key: 'g2',
                keepId: 'x',
                files: [{ id: 'x' }, { id: 'y' }],
            },
        ];

        assert.deepEqual(Array.from(selectExtraFileIds(groups, { includeUsers: false })), ['b', 'y']);
        assert.deepEqual(Array.from(selectExtraFileIds(groups, { includeUsers: true })), ['b', 'users/alice/c.png', 'y']);

        const hashes = new Map([
            ['g1', { status: 'exact', text: 'SHA-256 完全相同' }],
            ['g2', { status: 'different', text: '内容不同' }],
        ]);
        assert.deepEqual(
            Array.from(selectExtraFileIds(groups, { includeUsers: false, onlyExactVerified: true, groupHashes: hashes })),
            ['b']
        );

        assert.deepEqual(filterDeletableIds(['a.png', 'users/top.han/x.png', 'user/bob/y.png'], false), {
            allowed: ['a.png'],
            blocked: ['users/top.han/x.png', 'user/bob/y.png'],
        });
        assert.deepEqual(filterDeletableIds(['a.png', 'users/top.han/x.png'], true), {
            allowed: ['a.png', 'users/top.han/x.png'],
            blocked: [],
        });

        assert.equal(classifyHashResults([{ id: 'a' }, { id: 'b' }], new Map([['a', 'h1'], ['b', 'h1']])).status, 'exact');
        assert.equal(classifyHashResults([{ id: 'a' }, { id: 'b' }, { id: 'c' }], new Map([['a', 'h1'], ['b', 'h1'], ['c', 'h2']])).status, 'partial');
        assert.equal(classifyHashResults([{ id: 'a' }, { id: 'b' }], new Map([['a', 'h1'], ['b', 'h2']])).status, 'different');
    });
});
