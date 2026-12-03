import assert from 'node:assert/strict';
import { browseFileName, readBrowseFlag } from '../frontend-dist/js/browse-view.js';

assert.equal(browseFileName('probably_stolen/original/鱼.png'), '鱼.png');
assert.equal(browseFileName('probably_stolen/original/.22_SR弹药.png'), '.22_SR弹药.png');
assert.equal(browseFileName('https://cycasimg.xyz/file/probably_stolen/original/a%20b.png'), 'a b.png');
assert.equal(browseFileName(''), '');

assert.equal(readBrowseFlag(null, true), true);
assert.equal(readBrowseFlag('1', false), true);
assert.equal(readBrowseFlag('0', true), false);
assert.equal(readBrowseFlag('maybe', true), true);

console.log('browse view checks ok');
