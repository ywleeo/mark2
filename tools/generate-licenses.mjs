/**
 * 生成 public/third-party-licenses.json —— 随应用分发的第三方许可清单。
 *
 * 数据来源：
 *   - Rust：Cargo 锁定的 macOS arm64 与 Windows x64 运行期依赖。
 *   - 前端：package-lock.json 锁定的浏览器生产依赖。
 *   - 上游补充：按组件版本保存包归档缺失的公告与许可原文，并保留来源。
 *
 * 依赖变化后运行：npm run licenses:generate
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'public/third-party-licenses.json');
const upstreamNotices = JSON.parse(fs.readFileSync(new URL('./licenses/upstream-notices.json', import.meta.url), 'utf8'));
const CARGO = path.join(os.homedir(), '.cargo/bin/cargo');
const CARGO_BIN = fs.existsSync(CARGO) ? CARGO : 'cargo';

const LICENSE_FILE_RE = /^(licen[cs]e|copying|notice|copyright)([-._][a-z0-9_.-]+)?$/i;
const CODE_FILE_RE = /\.(m?js|cjs|ts|py|json|sh|ya?ml|toml|css|html)$/i;
const MAX_TEXT_BYTES = 200 * 1024;

/** 读取锁定的 Cargo 依赖，不允许解析时改写 Cargo.lock。 */
function runCargo(args) {
    return execFileSync(CARGO_BIN, args, {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 128 * 1024 * 1024,
    });
}

/** 收集包内许可、版权和 NOTICE 文件，包含 Cargo 显式声明的文件。 */
function readLicenseTexts(dir, licenseFile) {
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return null;
    }
    const files = new Set(entries
        .filter(entry => entry.isFile() && LICENSE_FILE_RE.test(entry.name) && !CODE_FILE_RE.test(entry.name))
        .map(entry => path.join(dir, entry.name))
        .sort());
    if (licenseFile) files.add(path.resolve(dir, licenseFile));
    const chunks = [];
    for (const file of files) {
        try {
            const stat = fs.statSync(file);
            if (stat.size > MAX_TEXT_BYTES) continue;
            const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
            if (text) chunks.push({ name: path.basename(file), text });
        } catch {
            // 单个文件读不了就跳过，不影响清单生成
        }
    }
    if (chunks.length === 0) return null;
    return chunks
        .map(chunk => (chunks.length > 1 ? `===== ${chunk.name} =====\n\n${chunk.text}` : chunk.text))
        .join('\n\n');
}

/** 将常见的仓库简写标准化成项目主页地址。 */
function normalizeUrl(url) {
    if (!url || typeof url !== 'string') return '';
    let value = url.trim();
    if (value.startsWith('git+')) value = value.slice(4);
    if (value.startsWith('git://')) value = `https://${value.slice(6)}`;
    if (value.startsWith('github:')) value = `https://github.com/${value.slice(7)}`;
    value = value.replace(/\.git$/, '');
    if (/^[^:/]+\/[^/]+$/.test(value)) value = `https://github.com/${value}`;
    return value;
}

/** 兼容 npm 和 Cargo 的项目仓库字段。 */
function pickRepository(value) {
    if (!value) return '';
    if (typeof value === 'string') return normalizeUrl(value);
    return normalizeUrl(value.url || value.directory || '');
}

/** 保留包声明的许可标识，自定义许可由附带的原文说明。 */
function normalizeLicense(value) {
    if (!value) return 'UNKNOWN';
    if (typeof value === 'string') {
        return /^SEE LICEN[CS]E/i.test(value) ? 'Custom license' : value;
    }
    if (Array.isArray(value)) return value.map(normalizeLicense).filter(Boolean).join(' OR ');
    if (typeof value === 'object' && value.type) return normalizeLicense(value.type);
    return 'UNKNOWN';
}

/** 使用固定的字符顺序，避免系统语言影响清单内容。 */
function compareStrings(left, right) {
    if (left === right) return 0;
    return left < right ? -1 : 1;
}

/** 对完全相同的许可全文去重。 */
function makeTextStore() {
    const texts = new Map();
    return {
        add(text) {
            if (!text) return null;
            const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
            if (!texts.has(hash)) texts.set(hash, text);
            return hash;
        },
        toObject() {
            return Object.fromEntries([...texts.entries()].sort(([a], [b]) => compareStrings(a, b)));
        },
    };
}

/** 补充依赖包没有内置的上游许可和版权声明。 */
function licenseText(source, name, version, localText) {
    const upstream = upstreamNotices.packages[`${source}:${name}@${version}`];
    if (!upstream) return localText;
    return upstream.map(key => {
        const { url, text } = upstreamNotices.documents[key];
        return `${url}\n\n${text}`;
    }).join('\n\n');
}

/** 汇总两个发行渠道对应的 Rust 运行期依赖。 */
function collectCargo(store) {
    const metadata = JSON.parse(runCargo([
        'metadata',
        '--locked',
        '--format-version', '1',
        '--manifest-path', path.join('src-tauri', 'Cargo.toml'),
    ]));
    const byKey = new Map();
    for (const pkg of metadata.packages) {
        byKey.set(`${pkg.name}@${pkg.version}`, pkg);
    }

    const targets = [
        { triple: 'aarch64-apple-darwin', feature: 'github' },
        { triple: 'aarch64-apple-darwin', feature: 'mas' },
        { triple: 'x86_64-pc-windows-msvc', feature: 'github' },
    ];
    const roots = new Set(metadata.workspace_members);
    const seen = new Set();
    const packages = [];
    for (const target of targets) {
        const output = runCargo([
            'tree', '-e', 'normal',
            '--locked', '--no-default-features', '--features', target.feature,
            '--manifest-path', path.join('src-tauri', 'Cargo.toml'),
            '--target', target.triple,
            '--prefix', 'none',
            '--format', '{p}',
        ]);
        for (const rawLine of output.split('\n')) {
            const line = rawLine.trim().replace(/\s+\(\*\)$/, '');
            const match = line.match(/^(.+?) v([^\s()]+)(?:\s+\(.*\))?$/);
            if (!match) continue;
            const name = match[1].trim();
            const version = match[2];
            const key = `${name}@${version}`;
            if (seen.has(key)) continue;
            const pkg = byKey.get(key);
            if (!pkg || roots.has(pkg.id)) continue;
            seen.add(key);
            const text = licenseText('cargo', name, version, readLicenseTexts(path.dirname(pkg.manifest_path), pkg.license_file));
            packages.push({
                source: 'cargo',
                name,
                version,
                license: normalizeLicense(pkg.license),
                url: pickRepository(pkg.repository) || pkg.homepage || '',
                textId: store.add(text),
            });
        }
    }
    return packages;
}

/** 汇总前端生产依赖，排除 Vite 不会打包的按平台安装的 Node 原生模块。 */
function collectNpm(store) {
    const lockFile = path.join(ROOT, 'package-lock.json');
    const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    const packages = [];
    for (const [key, meta] of Object.entries(lock.packages || {})) {
        if (!key.startsWith('node_modules/')) continue;
        if (meta.dev) continue;
        if (meta.optional && (meta.os || meta.cpu)) continue;
        const dir = path.join(ROOT, key);
        let manifest;
        try {
            manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
        } catch (error) {
            throw new Error(`无法读取 ${key}，请先运行 npm ci：${error.message}`);
        }
        if (meta.version && manifest.version !== meta.version) {
            throw new Error(`${key} 的安装版本与 package-lock.json 不一致，请运行 npm ci`);
        }
        const name = manifest.name || key.split('node_modules/').pop();
        const version = meta.version || manifest.version || '';
        packages.push({
            source: 'npm',
            name,
            version,
            license: normalizeLicense(manifest.license || manifest.licenses),
            url: pickRepository(manifest.repository) || normalizeUrl(manifest.homepage),
            textId: store.add(licenseText('npm', name, version, readLicenseTexts(dir))),
        });
    }
    return packages;
}

/** 生成或校验可重复的发行清单，校验模式不会改写工作区。 */
function main() {
    const { values: { check } } = parseArgs({ options: { check: { type: 'boolean' } } });
    const store = makeTextStore();
    const packages = [...collectCargo(store), ...collectNpm(store)]
        .sort((a, b) => compareStrings(a.name, b.name) || compareStrings(a.version, b.version));

    const textObject = store.toObject();
    const missing = packages.filter(pkg => !pkg.textId);
    if (missing.length) {
        throw new Error(`缺少以下依赖的许可全文：${missing.map(pkg => `${pkg.source}:${pkg.name}@${pkg.version}`).join(', ')}`);
    }
    const output = {
        targets: ['macos-arm64', 'windows-x64'],
        packages,
        texts: textObject,
    };
    const serialized = JSON.stringify(output);
    const previous = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : '';
    if (previous !== serialized) {
        if (check) throw new Error('第三方许可清单与当前依赖不一致，请运行 npm run licenses:generate 并提交更新');
        fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
        fs.writeFileSync(OUT_FILE, serialized);
    }

    const sizeKb = Math.round(fs.statSync(OUT_FILE).size / 1024);
    const withText = packages.filter(pkg => pkg.textId).length;
    console.log(`[licenses] ${packages.length} 个组件（${withText} 个带许可全文），${Object.keys(textObject).length} 份文本，${sizeKb} KB → ${path.relative(ROOT, OUT_FILE)}`);
}

main();
