import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();

const NODE_ONLY_IMPORT_RE = /(?:import\s+[\s\S]*?\s+from\s+|import\s*\(\s*)['"]((?:node:)?(?:fs|fs\/promises|path|child_process|os|worker_threads|cluster)|better-sqlite3|hono|@hono\/node-server)['"]/g;
const SECRET_PATTERNS = [
    /ghp_[A-Za-z0-9]{20,}/,
    /github_pat_[A-Za-z0-9_]{20,}/,
    /AKIA[0-9A-Z]{16}/,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];

function walkFiles(dir, predicate = () => true) {
    const out = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
            out.push(...walkFiles(full, predicate));
        } else if (predicate(full)) {
            out.push(full);
        }
    }
    return out;
}

describe('architecture and documentation guardrails', () => {
    it('validates .github/breaking-updates/breaking-updates.json against manifest rules', () => {
        const raw = readFileSync(join(ROOT, '.github/breaking-updates/breaking-updates.json'), 'utf8');
        const manifest = JSON.parse(raw);

        assert.equal(manifest.schemaVersion, 1);
        assert.ok(Array.isArray(manifest.updates));

        const seenIds = new Set();
        for (const item of manifest.updates) {
            assert.match(item.id, /^[A-Za-z0-9._-]+$/, `Invalid breaking update id: ${item.id}`);
            assert.equal(seenIds.has(item.id), false, `Duplicate breaking update id: ${item.id}`);
            seenIds.add(item.id);
            assert.equal(typeof item.enabled, 'boolean');
            assert.ok(
                item.introducedCommit === '' || /^[0-9a-f]{40}$/.test(item.introducedCommit),
                `introducedCommit must be empty or 40-char lowercase hex SHA: ${item.id}`
            );
            assert.equal(typeof item.title?.zh, 'string');
            assert.equal(typeof item.title?.en, 'string');
            assert.equal(typeof item.summary?.zh, 'string');
            assert.equal(typeof item.summary?.en, 'string');
            assert.ok(Array.isArray(item.changes?.zh));
            assert.ok(Array.isArray(item.changes?.en));
        }
    });

    it('keeps all shared functions/ code free of Node-only imports', () => {
        const files = walkFiles(join(ROOT, 'functions'), file => file.endsWith('.js'));
        const violations = [];
        for (const file of files) {
            const content = readFileSync(file, 'utf8');
            const matches = [...content.matchAll(NODE_ONLY_IMPORT_RE)].map(m => m[1]);
            if (matches.length > 0) {
                violations.push(`${relative(ROOT, file)}: ${matches.join(', ')}`);
            }
        }
        assert.deepEqual(violations, []);
    });

    it('registers critical upload, admin user, and /api/user/* routes in serverImports smoke check', () => {
        const smoke = readFileSync(join(ROOT, 'test/smoke/serverImports.mjs'), 'utf8');
        const userRoutes = walkFiles(join(ROOT, 'functions/api/user'), file => file.endsWith('.js') && !file.endsWith('_middleware.js'));
        assert.ok(userRoutes.length >= 6);
        for (const route of userRoutes) {
            const rel = relative(join(ROOT, 'functions'), route).replace(/\\/g, '/');
            assert.ok(smoke.includes(rel), `Missing ${rel} in test/smoke/serverImports.mjs`);
        }
        assert.ok(smoke.includes('api/manage/users.js'));
        assert.ok(smoke.includes('api/auth/register.js'));
        assert.ok(smoke.includes('api/uploadQuota.js'));
        assert.ok(smoke.includes('api/user/password.js'));
        assert.ok(smoke.includes('api/user/_middleware.js'));
    });

    it('exports valid onRequest handlers in every non-util route file under functions/api/user and functions/api/manage/users.js', () => {
        const files = [
            join(ROOT, 'functions/api/manage/users.js'),
            ...walkFiles(join(ROOT, 'functions/api/user'), file => file.endsWith('.js')),
        ];
        for (const file of files) {
            const content = readFileSync(file, 'utf8');
            const hasExport = /export\s+(?:async\s+)?function\s+onRequest(?:Get|Post|Put|Delete|Patch|Options)?\b/.test(content)
                || /export\s+const\s+onRequest\b/.test(content);
            assert.ok(hasExport, `${relative(ROOT, file)} must export an onRequest handler`);
        }
    });

    it('enforces assertUserOwnsPath on every /api/user/* data route', () => {
        const files = walkFiles(join(ROOT, 'functions/api/user'), file =>
            file.endsWith('.js')
            && !file.endsWith('_middleware.js')
            && !file.endsWith('/me.js')
            && !file.endsWith('/password.js')
            && !file.endsWith('/oauth/unlink.js')
            && !file.endsWith('/oauth/bind-complete.js')
        );
        assert.ok(files.length >= 5);
        for (const file of files) {
            const content = readFileSync(file, 'utf8');
            assert.ok(content.includes('assertUserOwnsPath'), `${relative(ROOT, file)} must enforce assertUserOwnsPath`);
        }
    });

    it('enforces checkExclusiveFolderUploadAccess on every upload entry point', () => {
        const uploadEntries = [
            'functions/upload/index.js',
            'functions/upload/chunkUpload.js',
            'functions/upload/chunkMerge.js',
            'functions/upload/huggingface/getUploadUrl.js',
            'functions/upload/huggingface/commitUpload.js',
        ];
        for (const entry of uploadEntries) {
            const content = readFileSync(join(ROOT, entry), 'utf8');
            assert.ok(
                content.includes('checkExclusiveFolderUploadAccess'),
                `${entry} must enforce checkExclusiveFolderUploadAccess`
            );
        }
    });

    it('enforces checkAndConsumeUploadQuota on primary upload entry points', () => {
        const quotaEntries = [
            'functions/upload/index.js',
            'functions/upload/chunkUpload.js',
            'functions/upload/huggingface/getUploadUrl.js',
        ];
        for (const entry of quotaEntries) {
            const content = readFileSync(join(ROOT, entry), 'utf8');
            assert.ok(
                content.includes('checkAndConsumeUploadQuota'),
                `${entry} must enforce checkAndConsumeUploadQuota`
            );
        }
    });

    it('loads both frontend overlay scripts from frontend-dist/index.html', () => {
        const html = readFileSync(join(ROOT, 'frontend-dist/index.html'), 'utf8');
        assert.ok(html.includes('/js/browse-view.js'));
        assert.ok(html.includes('/js/user-space.js'));
    });

    it('keeps test files free of hardcoded real credentials and registers every test suite in test/README.md', () => {
        const testFiles = readdirSync(join(ROOT, 'test')).filter(name => name.endsWith('.test.js')).sort();
        const readme = readFileSync(join(ROOT, 'test/README.md'), 'utf8');

        for (const name of testFiles) {
            const content = readFileSync(join(ROOT, 'test', name), 'utf8');
            for (const pattern of SECRET_PATTERNS) {
                assert.equal(pattern.test(content), false, `Potential secret detected in test/${name}`);
            }
            assert.ok(readme.includes(name), `test/${name} must be listed in test/README.md`);
        }
    });

    it('ensures every standalone top-level-await test excluded from mocha is executed by scripts/run-tests.mjs', () => {
        const runner = readFileSync(join(ROOT, 'scripts/run-tests.mjs'), 'utf8');
        const excluded = [...runner.matchAll(/'--exclude',\s*'([^']+)'/g)].map(m => m[1]);
        for (const file of excluded) {
            assert.ok(
                runner.includes(`run('node', ['${file}'])`),
                `Excluded test ${file} must still be executed by scripts/run-tests.mjs`
            );
        }
    });
});
