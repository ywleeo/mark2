// Use real tarballs and empty host projects so workspace hoisting cannot mask missing dependencies.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { build } from 'vite';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const stage = mkdtempSync(join(realpathSync(tmpdir()), 'mark2-consumers-'));
const fixtures = join(repo, 'tools/packages');
const npm = (cwd, ...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
});
const tarballs = [];
console.log('Package staging directory', stage);
for (const kind of ['reader', 'editor']) {
    const pkg = kind === 'reader' ? 'renderer' : 'editor';
    const tar = npm(repo, 'pack', '-w', '@mark2/' + pkg, '--silent', '--pack-destination', stage).trim();
    tarballs.push(join(stage, tar));
    const dir = join(stage, kind);
    cpSync(join(fixtures, 'reader'), dir, { recursive: true });
    if (kind === 'editor') cpSync(join(fixtures, kind), dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}\n');
    npm(dir, 'install', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline', ...tarballs);
    const packages = Object.keys(JSON.parse(readFileSync(join(dir, 'package-lock.json'))).packages);
    const forbidden = kind === 'reader' ? /@mark2\/editor|@tiptap|prosemirror-|@tauri-apps/ : /@tauri-apps/;
    assert.deepEqual(packages.filter(id => forbidden.test(id)), []);
    if (kind === 'editor') {
        for (const name of ['@tiptap/core', '@tiptap/pm', 'prosemirror-state', 'prosemirror-model', 'prosemirror-view']) {
            assert.equal(packages.filter(id => id.endsWith('node_modules/' + name)).length, 1, name);
        }
    }
    const { output } = await build({ root: dir, configFile: false, logLevel: 'error', base: './' });
    const chunks = output.filter(file => file.type === 'chunk');
    for (const chunk of chunks) {
        for (const id of Object.keys(chunk.modules)) {
            assert.ok(!forbidden.test(id) && !id.startsWith(repo), 'Unexpected import ' + id);
        }
    }
    const bytes = chunks.reduce((sum, chunk) => sum + gzipSync(chunk.code).length, 0);
    console.log(kind, packages.length - 1, 'dependencies, compressed JS bytes', bytes);
}
