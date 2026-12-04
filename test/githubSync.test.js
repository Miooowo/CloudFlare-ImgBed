import assert from 'node:assert/strict';
import {
    buildMetadata,
    changesFromCompare,
    changesFromPush,
    fileIdForRepoPath,
    fitKvMetadata,
    githubSyncConfig,
    isOwnedGithubRecord,
    isSyncedImage,
    listedFilesMayBeTruncated,
    publicFileUrl,
    repoImagesMissingFromIndex,
    verifyGithubSignature,
} from '../functions/utils/github/githubSync.js';
import { publicListCacheKey } from '../functions/utils/publicListCache.js';

const config = githubSyncConfig({});

assert.equal(config.repo, 'Miooowo/miowo_photobed');
assert.equal(config.branch, 'main');
assert.equal(config.path, '');
assert.equal(config.customUrl, 'https://cdn.jsdelivr.net/gh/Miooowo/miowo_photobed@main');

assert.equal(
    fileIdForRepoPath('probably_stolen/original/.22 SR弹药.png'),
    'probably_stolen/original/.22_SR弹药.png'
);
assert.equal(isSyncedImage('probably_stolen/large/a.webp', config.path), true);
assert.equal(isSyncedImage('canon/photo.png', config.path), true);
assert.equal(isSyncedImage('新文件夹/图片.jpg', config.path), true);
assert.equal(isSyncedImage('probably_stolen/note.txt', config.path), false);
assert.equal(isSyncedImage('outside/photo.png', 'probably_stolen'), false);

const commit = 'a'.repeat(40);
assert.equal(
    publicFileUrl(config, 'probably_stolen/original/a b.png', commit),
    `https://cdn.jsdelivr.net/gh/Miooowo/miowo_photobed@${commit}/probably_stolen/original/a%20b.png`
);

const changes = changesFromCompare([
    { status: 'added', filename: 'probably_stolen/large/new.webp', sha: 'blob1' },
    { status: 'added', filename: '新文件夹/图片.jpg', sha: 'blob4' },
    { status: 'modified', filename: 'README.md', sha: 'blob2' },
    { status: 'removed', filename: 'probably_stolen/original/old.png' },
    {
        status: 'renamed',
        filename: 'probably_stolen/original/next.png',
        previous_filename: 'probably_stolen/original/prev.png',
        sha: 'blob3',
    },
], config);
assert.deepEqual(changes.map(change => change.action + ':' + change.repoPath), [
    'upsert:probably_stolen/large/new.webp',
    'upsert:新文件夹/图片.jpg',
    'remove:probably_stolen/original/old.png',
    'remove:probably_stolen/original/prev.png',
    'upsert:probably_stolen/original/next.png',
]);

const pushed = changesFromPush({
    commits: [{ added: ['probably_stolen/original/new.png'], modified: ['README.md'], removed: [] }],
}, config);
assert.deepEqual(pushed, [{ action: 'upsert', repoPath: 'probably_stolen/original/new.png', blobSha: '' }]);
assert.equal(changesFromPush({ commits: new Array(20).fill({ added: [] }) }, config), null);

const metadata = buildMetadata(config, changes[0], commit, { Tags: ['kept'], FileSize: '1.20' });
assert.equal(metadata.Channel, 'External');
assert.equal(metadata.ChannelName, 'GitHub');
assert.equal(metadata.Directory, 'probably_stolen/large/');
assert.equal(metadata.FileType, 'image/webp');
assert.deepEqual(metadata.Tags, ['kept']);
assert.equal(metadata.FileSize, '1.20');
assert.equal(metadata.ExternalLink.includes(commit), true);

assert.equal(isOwnedGithubRecord({ Channel: 'TelegramNew' }, config, 'probably_stolen/a.png'), false);
assert.equal(isOwnedGithubRecord({
    Channel: 'External',
    ExternalLink: 'https://cdn.jsdelivr.net/gh/Miooowo/miowo_photobed@main/probably_stolen/original/a%20b.png',
}, config, 'probably_stolen/original/a b.png'), true);

const body = '{"ok":true}';
const secret = 'test-secret';
const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
);
const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
const header = 'sha256=' + [...mac].map(byte => byte.toString(16).padStart(2, '0')).join('');
const bulky = fitKvMetadata({ ...metadata, UploadAddress: 'x'.repeat(2000), Tags: ['a'.repeat(2000)] });
assert.ok(new TextEncoder().encode(JSON.stringify(bulky)).length <= 1024);
assert.equal(bulky.ExternalLink, metadata.ExternalLink);
assert.equal(bulky.Channel, 'External');

assert.equal(await verifyGithubSignature(secret, body, header), true);
assert.equal(await verifyGithubSignature(secret, body, header.replace('a', 'b')), false);
assert.equal(await verifyGithubSignature(secret, body + ' ', header), false);

assert.equal(listedFilesMayBeTruncated({
    commits: [{ added: ['a.png'], modified: [], removed: [] }],
}, null), false);
assert.equal(listedFilesMayBeTruncated({ commits: new Array(20).fill({ added: ['a.png'] }) }, null), true);
assert.equal(listedFilesMayBeTruncated({
    commits: [{ added: new Array(300).fill('a.png'), modified: [], removed: [] }],
}, null), true);
assert.equal(listedFilesMayBeTruncated({
    commits: [{ added: ['a.png'], modified: [], removed: [] }],
}, new Array(300).fill({ filename: 'a.png' })), true);

assert.deepEqual(repoImagesMissingFromIndex([
    'slay the spire 2/images/packed/card_portraits/beta.png',
    'slay the spire 2/images/packed/intents/intent_unknown.png',
    'notes.txt',
    'outside/photo.png',
], [
    'slay_the_spire_2/images/packed/card_portraits/beta.png',
], 'slay the spire 2'), [
    'slay the spire 2/images/packed/intents/intent_unknown.png',
]);

assert.equal(
    publicListCacheKey('https://cycasimg.xyz', 'slay_the_spire_2/images/packed/', false, 3),
    'https://cycasimg.xyz/api/publicFileList?dir=slay_the_spire_2/images/packed&recursive=false&v=2&gen=3'
);

console.log('github sync checks ok');
