const IMAGE_TYPES = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    avif: 'image/avif',
    svg: 'image/svg+xml',
    ico: 'image/x-icon',
};

const UNSAFE_SEGMENT = /[\\:\*\?"'<>\| \(\)\[\]\{\}#%\^`~;@&=\+\$,]/g;

// push 载荷和 compare 接口在文件数达到这个上限后会丢掉后面的路径。
export const GITHUB_DIFF_FILE_CAP = 300;

export function githubSyncConfig(env = {}) {
    const repo = String(env.GITHUB_SYNC_REPO || 'Miooowo/miowo_photobed').trim();
    const branch = String(env.GITHUB_SYNC_BRANCH || 'main').trim();
    const path = String(env.GITHUB_SYNC_PATH == null ? '' : env.GITHUB_SYNC_PATH).replace(/^\/+|\/+$/g, '');
    const customUrl = String(env.GITHUB_SYNC_CUSTOM_URL || `https://cdn.jsdelivr.net/gh/${repo}@${branch}`).replace(/\/+$/, '');
    return {
        repo,
        branch,
        path,
        customUrl,
        webhookSecret: String(env.GITHUB_WEBHOOK_SECRET || ''),
    };
}

export function githubHeaders() {
    return {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'CloudFlare-ImgBed',
        'X-GitHub-Api-Version': '2022-11-28',
    };
}

export function fileIdForRepoPath(repoPath) {
    const parts = String(repoPath || '').split('/').filter(Boolean).map(sanitizeSegment);
    const name = parts.pop() || '';
    const folder = parts.filter(Boolean).join('/');
    return folder ? `${folder}/${name}` : name;
}

export function isSyncedImage(repoPath, basePath) {
    const path = String(repoPath || '').replace(/^\/+/, '');
    if (!path || path.endsWith('/')) return false;
    const base = String(basePath || '').replace(/^\/+|\/+$/g, '');
    // 空路径表示整个仓库。图片在任意文件夹里都会同步。
    if (base && path !== base && !path.startsWith(`${base}/`)) return false;
    const name = path.split('/').pop() || '';
    const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    return Object.prototype.hasOwnProperty.call(IMAGE_TYPES, extension);
}

export function publicFileUrl(config, repoPath, commitSha) {
    const base = commitSha
        ? `https://cdn.jsdelivr.net/gh/${config.repo}@${commitSha}`
        : config.customUrl;
    const encoded = String(repoPath).split('/').map(encodeURIComponent).join('/');
    return `${base}/${encoded}`;
}

// 普通的 PicGo 推送直接带文件列表。提交过多时返回 null，改走 compare 接口。
export function changesFromPush(payload, config) {
    const commits = payload && Array.isArray(payload.commits) ? payload.commits : [];
    if (!commits.length || commits.length >= 20) return null;
    const files = [];
    for (const commit of commits) {
        for (const filename of commit.removed || []) files.push({ status: 'removed', filename });
        for (const filename of commit.added || []) files.push({ status: 'added', filename, sha: '' });
        for (const filename of commit.modified || []) files.push({ status: 'modified', filename, sha: '' });
    }
    return changesFromCompare(files, config);
}

// 提交过多、单个提交的文件列表达到上限，或 compare 只返回了上限条数时，文件列表不完整。
export function listedFilesMayBeTruncated(payload, compareFiles) {
    const commits = payload && Array.isArray(payload.commits) ? payload.commits : [];
    if (!commits.length || commits.length >= 20) return true;
    let total = 0;
    for (const commit of commits) {
        const count = ['added', 'modified', 'removed'].reduce((sum, key) => {
            const names = commit && commit[key];
            return sum + (Array.isArray(names) ? names.length : 0);
        }, 0);
        if (count >= GITHUB_DIFF_FILE_CAP) return true;
        total += count;
    }
    if (total >= GITHUB_DIFF_FILE_CAP) return true;
    return Array.isArray(compareFiles) && compareFiles.length >= GITHUB_DIFF_FILE_CAP;
}

// 仓库里有、索引里没有的图片。路径会先按上传规则把空格等字符换成下划线。
export function repoImagesMissingFromIndex(paths, indexedIds, basePath) {
    const indexed = indexedIds instanceof Set ? indexedIds : new Set(indexedIds || []);
    const missing = [];
    for (const repoPath of paths || []) {
        if (!isSyncedImage(repoPath, basePath)) continue;
        const fileId = fileIdForRepoPath(repoPath);
        if (!indexed.has(fileId)) missing.push(repoPath);
    }
    return missing;
}

export function changesFromCompare(files, config) {
    const changes = [];
    for (const file of files || []) {
        const status = file.status;
        if ((status === 'renamed' || status === 'removed') && file.previous_filename && isSyncedImage(file.previous_filename, config.path)) {
            changes.push({ action: 'remove', repoPath: file.previous_filename });
        }
        if (status === 'removed' && isSyncedImage(file.filename, config.path)) {
            changes.push({ action: 'remove', repoPath: file.filename });
        }
        if (['added', 'modified', 'changed', 'copied', 'renamed'].includes(status) && isSyncedImage(file.filename, config.path)) {
            changes.push({
                action: 'upsert',
                repoPath: file.filename,
                blobSha: file.sha || '',
            });
        }
    }
    return changes;
}

export function buildMetadata(config, change, commitSha, previous = null) {
    const fileId = fileIdForRepoPath(change.repoPath);
    const name = fileId.split('/').pop();
    const folder = fileId.includes('/') ? fileId.slice(0, fileId.lastIndexOf('/')) : '';
    const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    const prior = previous && typeof previous === 'object' ? previous : {};
    return {
        ...prior,
        FileName: name,
        FileType: IMAGE_TYPES[extension] || prior.FileType || 'application/octet-stream',
        FileSize: prior.FileSize || '0.00',
        ListType: prior.ListType || 'None',
        TimeStamp: prior.TimeStamp || Date.now(),
        Label: prior.Label || 'None',
        Directory: folder ? `${folder}/` : '',
        Tags: Array.isArray(prior.Tags) ? prior.Tags : [],
        Channel: 'External',
        ChannelName: 'GitHub',
        ExternalLink: publicFileUrl(config, change.repoPath, commitSha),
        GithubPath: change.repoPath,
        GithubSha: change.blobSha || commitSha || '',
    };
}

// KV metadata 最大 1024 字节。优先保留访问所需的外链。
export function fitKvMetadata(metadata) {
    const copy = { ...metadata };
    const size = () => new TextEncoder().encode(JSON.stringify(copy)).length;
    if (size() <= 1024) return copy;
    delete copy.GithubPath;
    delete copy.UploadAddress;
    delete copy.Tags;
    if (size() <= 1024) return copy;
    delete copy.GithubSha;
    delete copy.Label;
    return copy;
}

export function isOwnedGithubRecord(metadata, config, repoPath) {
    if (!metadata || typeof metadata !== 'object') return false;
    if (metadata.Channel && metadata.Channel !== 'External') return false;
    if (metadata.GithubPath === repoPath || metadata.ChannelName === 'GitHub') return true;
    const link = String(metadata.ExternalLink || '');
    if (!link.includes(config.repo)) return false;
    let decoded = link;
    try {
        decoded = decodeURIComponent(link);
    } catch {
        decoded = link;
    }
    return decoded.includes(repoPath);
}

export async function verifyGithubSignature(secret, body, header) {
    const signature = String(header || '');
    if (!signature.startsWith('sha256=')) return false;
    const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
    const expected = [...mac].map(byte => byte.toString(16).padStart(2, '0')).join('');
    const actual = signature.slice('sha256='.length).trim().toLowerCase();
    if (expected.length !== actual.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) {
        diff |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
    }
    return diff === 0;
}

function sanitizeSegment(segment) {
    return String(segment).replace(/\.\./g, '_').replace(UNSAFE_SEGMENT, '_');
}
