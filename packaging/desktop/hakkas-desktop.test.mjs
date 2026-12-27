// SPDX-License-Identifier: GPL-2.0-only
// node --test packaging/desktop/hakkas-desktop.test.mjs
import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {freePort, prepare, timeZone, userDirs} from './hakkas-desktop.mjs';

const examples = fileURLToPath(new URL('../../examples', import.meta.url));

test('the first start makes the configuration, the library and the example; later ones change nothing', t => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'hakkas-desktop-'));
    t.after(() => rmSync(home, {recursive: true}));
    const dirs = userDirs({}, home);
    assert.equal(prepare(dirs, examples, 'CET-1CEST,M3.5.0,M10.5.0/3'), true);
    const config = JSON.parse(readFileSync(path.join(dirs.conf, 'hakkas.json'), 'utf8'));
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.time_zone, 'CET-1CEST,M3.5.0,M10.5.0/3');
    const environments = path.join(dirs.library, 'environments');
    assert.deepEqual(['ahu.json', 'heating.json', 'thermostat.json'].filter(f => !readdirSync(environments).includes(f)), []);
    const [graph] = readdirSync(path.join(dirs.data, 'graphs'));
    assert.deepEqual(readdirSync(path.join(dirs.data, 'bindings')), [graph]);
    assert.equal(JSON.parse(readFileSync(path.join(dirs.data, 'graphs', graph), 'utf8')).id + '.json', graph);

    rmSync(path.join(dirs.data, 'graphs', graph));
    writeFileSync(path.join(environments, 'ahu.json'), 'mine');
    assert.equal(prepare(dirs, examples), false);
    assert.deepEqual(readdirSync(path.join(dirs.data, 'graphs')), []);
    assert.equal(readFileSync(path.join(environments, 'ahu.json'), 'utf8'), 'mine');
});

test('the time zone is the zone file\'s last line', t => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'hakkas-tz-'));
    t.after(() => rmSync(dir, {recursive: true}));
    writeFileSync(path.join(dir, 'tz'), 'TZif2\0\0\n\x01\nCET-1CEST,M3.5.0,M10.5.0/3\n');
    assert.equal(timeZone(path.join(dir, 'tz')), 'CET-1CEST,M3.5.0,M10.5.0/3');
    assert.equal(timeZone(path.join(dir, 'none')), 'UTC0');
});

test('a port pair with one taken is passed over', async t => {
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const taken = server.address().port;
    assert.ok(await freePort(taken - 1, 2) > taken);
});
