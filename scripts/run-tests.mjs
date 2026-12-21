import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);

function run(command, commandArgs) {
    const result = spawnSync(command, commandArgs, {
        stdio: 'inherit',
        shell: process.platform === 'win32',
    });
    if (result.status !== 0) {
        process.exit(result.status ?? 1);
    }
}

if (args.length > 0) {
    run('npx', ['--no-install', 'mocha', ...args]);
} else {
    // browseView.test.js and githubSync.test.js use top-level await as standalone Node scripts,
    // which mocha 8.x cannot require() under Node 22. Run them directly right after mocha.
    run('npx', ['--no-install', 'mocha', '--exclude', 'test/browseView.test.js', '--exclude', 'test/githubSync.test.js']);
    run('node', ['test/browseView.test.js']);
    run('node', ['test/githubSync.test.js']);
}
