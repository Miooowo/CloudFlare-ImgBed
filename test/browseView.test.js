import assert from 'node:assert/strict';
import { browseFileName, readBrowseFlag, isPackageLimitError, isBrowseRoot, isHomePath, isLibraryPath, publicFolders, loadRandomImage } from '../frontend-dist/js/browse-view.js';

assert.equal(browseFileName('probably_stolen/original/鱼.png'), '鱼.png');
assert.equal(browseFileName('probably_stolen/original/.22_SR弹药.png'), '.22_SR弹药.png');
assert.equal(browseFileName('https://cycasimg.xyz/file/probably_stolen/original/a%20b.png'), 'a b.png');
assert.equal(browseFileName(''), '');

assert.equal(readBrowseFlag(null, true), true);
assert.equal(readBrowseFlag('1', false), true);
assert.equal(readBrowseFlag('0', true), false);
assert.equal(readBrowseFlag('maybe', true), true);

assert.equal(isPackageLimitError('Package size exceeded the configured limit of 50 MB. Try the tree.'), true);
assert.equal(isPackageLimitError('{"url":"/file/a.png"}'), false);
assert.equal(isBrowseRoot('/browse'), true);
assert.equal(isBrowseRoot('/browse/'), true);
assert.equal(isBrowseRoot('/browse/dst'), false);
assert.equal(isHomePath('/'), true);
assert.equal(isHomePath(''), true);
assert.equal(isHomePath('/browse'), false);
assert.equal(isLibraryPath('/library'), true);
assert.equal(isLibraryPath('/library/'), true);
assert.equal(isLibraryPath('/browse'), false);
assert.deepEqual(publicFolders(['slay_the_spire_2', ' probably_stolen/ ', '*']), [
    { name: '全部图片', path: '', href: '/browse/' },
]);
assert.deepEqual(publicFolders(['slay_the_spire_2', 'probably_stolen/', 'slay_the_spire_2']), [
    { name: 'slay_the_spire_2', path: 'slay_the_spire_2', href: '/browse/slay_the_spire_2' },
    { name: 'probably_stolen', path: 'probably_stolen', href: '/browse/probably_stolen' },
]);
assert.deepEqual(publicFolders(null), []);
assert.deepEqual(publicFolders(['图片/原图']), [
    { name: '图片/原图', path: '图片/原图', href: '/browse/' + encodeURIComponent('图片') + '/' + encodeURIComponent('原图') },
]);

function response({ ok = true, type = 'application/json', text = '', json = null, blob = null }) {
    return {
        ok,
        headers: { get: () => type },
        text: async () => text,
        json: async () => json,
        blob: async () => blob,
    };
}

let draws = 0;
const retryingFetch = async (url) => {
    if (url === '/random') {
        draws += 1;
        return response({ json: { url: `/file/${draws}.png` } });
    }
    if (draws === 1) {
        return response({
            ok: false,
            type: 'text/plain',
            text: 'Package size exceeded the configured limit of 50 MB. Try https://github.com/Miooowo/miowo_photobed/tree/main/ instead.',
        });
    }
    return response({ type: 'image/png', blob: { size: 8 } });
};

const picked = await loadRandomImage(retryingFetch);
assert.equal(picked.url, '/file/2.png');
assert.equal(picked.blob.size, 8);

await assert.rejects(
    () => loadRandomImage(async () => response({
        ok: false,
        type: 'application/json',
        json: { error: 'Random is disabled' },
    })),
    /随机图没有打开/
);

console.log('browse view checks ok');
