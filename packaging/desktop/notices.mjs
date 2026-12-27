// SPDX-License-Identifier: GPL-2.0-only
// The licences of what the package contains, on standard output: the vendored C libraries and the
// npm packages of the editor, the emulator and its page (their lock files' non-development ones).
//   node packaging/desktop/notices.mjs <repository>
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
const licence = dir => readdirSync(dir).filter(f => /^(licen[cs]e|copying|notice)/i.test(f)).sort()
    .map(f => readFileSync(path.join(dir, f), 'utf8').trim()).join('\n\n');
const parts = new Map();
for (const name of ['cjson', 'mbedtls'])
    parts.set(name, licence(path.join(root, 'third_party', name)));
for (const project of ['frontend', 'emulators/colibri', 'emulators/ui']) {
    const lock = JSON.parse(readFileSync(path.join(root, project, 'package-lock.json'), 'utf8'));
    for (const [at, p] of Object.entries(lock.packages)) {
        const dir = path.join(root, project, at);
        if (at === '' || p.dev || p.devOptional || (p.optional && !existsSync(dir)))
            continue;
        parts.set(`${at.replace(/^.*node_modules\//, '')} ${p.version}`,
            licence(dir) || `Licence: ${p.license ?? 'not stated'}`);
    }
}
for (const [name, text] of parts) {
    if (text === '')
        throw new Error(`no licence found: ${name}`);
    process.stdout.write(`${'='.repeat(80)}\n${name}\n${'='.repeat(80)}\n\n${text}\n\n`);
}
