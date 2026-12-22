import assert from 'node:assert/strict';
import { loadFunction } from './helpers/loadFunction.js';
import {
    groupDuplicateFiles,
    normalizeDirectoryParam,
    normalizeFileSizeBytes,
    isImageRecord,
} from '../functions/api/manage/dedup/duplicates.js';
import {
    isDashboardPath,
    formatBytes,
    buildDuplicatesApiUrl,
    buildDeleteUrl,
    selectExtraFileIds,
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

    it('groups duplicate images in smart, name, and size modes', () => {
        const smart = groupDuplicateFiles(sampleFiles, { mode: 'smart', scope: 'images' });
        assert.equal(smart.totalFiles, 5);
        assert.equal(smart.imageFiles, 3);
        assert.equal(smart.duplicateGroupCount, 1);
        assert.equal(smart.duplicateFileCount, 2);
        assert.equal(smart.reclaimableBytes, 2048);
        assert.equal(smart.groups[0].reason, 'size+dims');
        assert.equal(smart.groups[0].keepId, 'a/old.png');

        const byName = groupDuplicateFiles(sampleFiles, { mode: 'name', scope: 'images' });
        assert.equal(byName.duplicateGroupCount, 1);
        assert.equal(byName.groups[0].reason, 'name');
        assert.deepEqual(
            byName.groups[0].files.map((f) => f.id),
            ['a/old.png', 'c/same-name.png']
        );

        const bySizeAll = groupDuplicateFiles(sampleFiles, { mode: 'size', scope: 'all' });
        assert.equal(bySizeAll.duplicateGroupCount, 1);
        assert.equal(bySizeAll.duplicateFileCount, 4);
    });

    it('normalizes metadata helpers safely', () => {
        assert.equal(normalizeDirectoryParam('..\\photos\\'), '_/photos/');
        assert.equal(normalizeDirectoryParam('/sub/dir'), 'sub/dir/');
        assert.equal(normalizeDirectoryParam(''), '');
        assert.equal(normalizeFileSizeBytes({ FileSizeBytes: 1234.6 }), 1235);
        assert.equal(normalizeFileSizeBytes({ FileSize: '1' }), 1024 * 1024);
        assert.equal(isImageRecord({ id: 'x.webp', metadata: {} }), true);
        assert.equal(isImageRecord({ id: 'x.bin', metadata: { FileType: 'application/octet-stream' } }), false);
    });

    it('handles GET /api/manage/dedup/duplicates and rejects non-GET methods', async () => {
        const route = await loadFunction('functions/api/manage/dedup/duplicates.js', {
            readIndex: async (_ctx, opts) => {
                assert.equal(opts.directory, 'a/');
                assert.equal(opts.count, -1);
                assert.equal(opts.includeSubdirFiles, true);
                return { success: true, files: sampleFiles.slice(0, 2), indexLastUpdated: 9999 };
            },
        });

        const postRes = await route.onRequest({
            request: new Request('https://test/api/manage/dedup/duplicates', { method: 'POST' }),
        });
        assert.equal(postRes.status, 405);

        const okRes = await route.onRequest({
            request: new Request('https://test/api/manage/dedup/duplicates?mode=smart&scope=images&dir=a'),
        });
        assert.equal(okRes.status, 200);
        const body = await okRes.json();
        assert.equal(body.duplicateGroupCount, 1);
        assert.equal(body.directory, 'a/');
        assert.equal(body.indexLastUpdated, 9999);
    });

    it('provides accurate frontend helper behavior', () => {
        assert.equal(isDashboardPath('/dashboard'), true);
        assert.equal(isDashboardPath('/dashboard/list'), true);
        assert.equal(isDashboardPath('/browse'), false);
        assert.equal(formatBytes(0), '0 B');
        assert.equal(formatBytes(2048), '2.00 KB');
        assert.equal(
            buildDuplicatesApiUrl({ mode: 'name', scope: 'all', dir: 'photos' }),
            '/api/manage/dedup/duplicates?mode=name&scope=all&dir=photos'
        );
        assert.equal(buildDeleteUrl('dir/我的 图片.png'), '/api/manage/delete/dir/%E6%88%91%E7%9A%84%20%E5%9B%BE%E7%89%87.png');

        const selected = selectExtraFileIds([
            { keepId: 'a', files: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
        ]);
        assert.deepEqual(Array.from(selected), ['b', 'c']);

        assert.equal(
            classifyHashResults([{ id: 'a' }, { id: 'b' }], new Map([['a', 'h1'], ['b', 'h1']])).status,
            'exact'
        );
        assert.equal(
            classifyHashResults([{ id: 'a' }, { id: 'b' }, { id: 'c' }], new Map([['a', 'h1'], ['b', 'h1'], ['c', 'h2']])).status,
            'partial'
        );
        assert.equal(
            classifyHashResults([{ id: 'a' }, { id: 'b' }], new Map([['a', 'h1'], ['b', 'h2']])).status,
            'different'
        );
    });
});
