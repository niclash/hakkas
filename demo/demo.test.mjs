// SPDX-License-Identifier: GPL-2.0-only
// The live demo as a visitor meets it: real instances, in their sandboxes. Needs the builds of hakkas,
// the editor and the emulator.   node --test demo/demo.test.mjs
//   HAKKAS_DEMO_SANDBOX=0   without the sandbox, where bubblewrap cannot run
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {after, before, describe, it} from 'node:test';
import {createGateway} from './gateway.mjs';

const sandbox = process.env.HAKKAS_DEMO_SANDBOX !== '0';
const state = mkdtempSync(path.join(tmpdir(), 'hakkas-demo-'));
const OPTIONS = {port: 0, base: '/demo', origins: [], proxied: true, state, sandbox, tickMs: 200};
let g, origin;

async function begin(options) {
    g = await createGateway({...OPTIONS, ...options}, () => {});
    origin = `http://127.0.0.1:${await g.listen()}`;
}
const call = async (method, at, {from = '203.0.113.7', body, headers = {}} = {}) => {
    const r = await fetch(`${origin}/demo/${at}`, {method, redirect: 'manual', headers: {'X-Forwarded-For': from,
        ...(method !== 'GET' && {Origin: origin}), ...headers}, ...(body !== undefined && {body: JSON.stringify(body)})});
    const text = await r.text();
    return {status: r.status, text, json: () => JSON.parse(text), headers: r.headers};
};
const open = (at, {from = '203.0.113.7', o = origin} = {}) => new Promise((resolve, reject) => {
    const w = new WebSocket(`${origin.replace('http', 'ws')}/demo/${at}`, {headers: {Origin: o, 'X-Forwarded-For': from}});
    w.onopen = () => resolve(w);
    w.onerror = () => reject(new Error('refused'));
});

// The controller's channels, over the emulator's control connection.
async function channels(id, from) {
    const w = new WebSocket(`${origin.replace('http', 'ws')}/demo/i/${id}/emulator/control`, {headers: {Origin: origin, 'X-Forwarded-For': from ?? '203.0.113.7'}});
    const values = {}, waiting = new Set();
    w.onmessage = e => {
        const m = JSON.parse(e.data);
        Object.assign(values, m.state?.values);
        for (const f of waiting)
            f();
    };
    await new Promise((resolve, reject) => { w.onopen = resolve; w.onerror = () => reject(new Error('refused')); });
    let n = 0;
    return {
        values, close: () => w.close(),
        set: v => {
            for (const [k, value] of Object.entries(v))
                w.send(JSON.stringify({set: {key: `${k}.source`, value, id: ++n}}));
        },
        until: (what, test, ms = 8000) => new Promise((resolve, reject) => {
            const late = setTimeout(() => {
                waiting.delete(check);
                reject(new Error(`not ${what}: ${JSON.stringify(values)}`));
            }, ms);
            const check = () => {
                if (test(values)) {
                    clearTimeout(late);
                    waiting.delete(check);
                    resolve();
                }
            };
            waiting.add(check);
            check();
        }),
    };
}

after(async () => {
    await g.close();
    rmSync(state, {recursive: true, force: true});
});

describe('pages', () => {
    before(() => begin());

    it('serves its own files, and nothing else', async () => {
        for (const at of ['', 'demo.css', 'i/shared/', 'i/shared/editor/', 'i/shared/editor/themes/dark.css', 'i/shared/emulator/',
            'i/shared/editor/environment/pictures/colibri_aiv.webp', 'i/shared/emulator/assets/modules/colibri_aiv/picture.webp'])
            assert.equal((await call('GET', at)).status, 200, at);
        for (const at of ['gateway.mjs', 'i/shared/editor/..%2f..%2f..%2fetc%2fpasswd', '%2e%2e%2fgateway.mjs', 'boards/..%2f..%2fpackage.json', 'i/shared/nothing', '%ff'])
            assert.ok([400, 404].includes((await call('GET', at)).status), at);
        assert.equal((await fetch(`${origin}/elsewhere`)).status, 404);
    });

    it('its scripts match its Content-Security-Policy', async () => {
        const r = await call('GET', 'i/shared/editor/');
        assert.match(r.text, /new URL\("ws"/);
        assert.equal(r.headers.get('content-security-policy').match(/'sha256-/g).length, r.text.match(/<script>/g).length);
    });

    it('refuses what does not come from its own pages', async () => {
        for (const headers of [{Origin: 'https://other.example'}, {Origin: 'null'}])
            assert.equal((await call('POST', 'api/instances/shared/start', {headers})).status, 403);
        await assert.rejects(open('i/shared/emulator/control', {o: 'https://other.example'}));
        await assert.rejects(open('i/shared/editor/ws', {o: 'https://other.example'}));
        assert.equal(g.instances.get('shared').state, 'stopped');
    });
});

describe('the shared controller', () => {
    let io;
    before(async () => {
        assert.equal((await call('POST', 'api/instances/shared/start')).status, 200);
        io = await channels('shared');
    });
    after(() => io.close());

    describe('its programs', {concurrency: true}, () => {
        it('Stairwell Light: on by the button when dark, off by itself, never in daylight', {timeout: 40000}, async () => {
            await io.until('off at first', v => v['io6.dq.1'] === false);
            io.set({'io3.di.1': true});
            await io.until('on', v => v['io6.dq.1'] === true);
            io.set({'io3.di.1': false, 'io2.ai.1': 7});
            await io.until('off in daylight', v => v['io6.dq.1'] === false);
            io.set({'io2.ai.1': 1});
            await io.until('on again', v => v['io6.dq.1'] === true);
            await io.until('off after its time', v => v['io6.dq.1'] === false, 17000);
        });

        it('Room Heating: heats a cold room, less with the window open', async () => {
            io.set({'io1.ai.1': 18, 'io2.ai.2': 9});
            await io.until('heating', v => v['io4.aq.1'] > 9 && v['io5.dq'] === true);
            io.set({'io3.di.2': true});
            await io.until('not heating', v => v['io4.aq.1'] < 0.5 && v['io5.dq'] === false);
            io.set({'io3.di.2': false});
            await io.until('heating again', v => v['io5.dq'] === true);
        });

        it('Pump Station: pumps from 85 % to 35 %, and its alarm is acknowledged', async () => {
            const level = percent => io.set({'io7.ai.1': 4 + percent * 0.16});
            level(60);
            level(90);
            await io.until('pumping', v => v['io6.dq.2'] === true && v['io4.aq.2'] > 8.5);
            level(50);
            await io.until('slower', v => v['io6.dq.2'] === true && v['io4.aq.2'] < 6);
            level(20);
            await io.until('stopped', v => v['io6.dq.2'] === false && v['io4.aq.2'] < 0.1);
            assert.equal(io.values['io6.dq.3'], false);
            level(98);
            await io.until('alarm', v => v['io6.dq.3'] === true);
            level(50);
            io.set({'io3.di.3': true});
            await io.until('acknowledged and gone', v => v['io6.dq.3'] === false);
        });
    });

    it('its configuration cannot be changed, and it sees no other files and no network', {skip: !sandbox}, () => {
        // The hakkas process inside the sandbox, from outside.
        const pids = readdirSync('/proc').filter(p => /^\d+$/.test(p)).filter(p => {
            try {
                return /hakkas\0.*--confdir\0\/conf\0/.test(readFileSync(`/proc/${p}/cmdline`, 'latin1')) && readFileSync(`/proc/${p}/mountinfo`, 'utf8').includes(path.basename(state));
            } catch {
                return false;
            }
        });
        assert.ok(pids.length > 0);
        const pid = pids.at(-1), mounts = readFileSync(`/proc/${pid}/mountinfo`, 'utf8').trim().split('\n').map(l => l.split(' '));
        const conf = mounts.find(m => m[4] === '/conf');
        assert.match(conf[5], /^ro,/);
        assert.ok(!mounts.some(m => ['/home', '/etc', '/var', '/run'].includes(m[4])));
        const devices = readFileSync(`/proc/${pid}/net/dev`, 'utf8').trim().split('\n').slice(2).map(l => l.trim().split(':')[0]);
        assert.deepEqual(devices, ['lo']);
        assert.match(readFileSync(`/proc/${pid}/status`, 'utf8'), /^CapEff:\t0+$/m);
    });

    it('the editor\'s connection reaches hakkas', async () => {
        const w = await open('i/shared/editor/ws');
        assert.equal(w.readyState, 1);
        w.close();
    });

    it('is reset by its only visitor, not over the heads of others', async () => {
        const other = await channels('shared', '198.51.100.9');
        assert.equal((await call('GET', 'api/instances/shared')).json().others, 1);
        assert.equal((await call('POST', 'api/instances/shared/reset')).status, 409);
        other.close();
        for (let i = 0; i < 50 && (await call('GET', 'api/instances/shared')).json().others > 0; i++)
            await new Promise(r => setTimeout(r, 50));
        const created = g.instances.get('shared').created, graphs = path.join(state, 'instances/shared/data/graphs');
        writeFileSync(path.join(graphs, 'mine.json'), '{}');
        assert.equal((await call('POST', 'api/instances/shared/reset')).status, 200);
        const now = (await call('POST', 'api/instances/shared/start')).json();
        assert.ok(now.created > created);
        assert.equal(readdirSync(graphs).length, 3);
    });

    it('starts afresh when its time is over, also with visitors', async () => {
        const visitor = await channels('shared'), i = g.instances.get('shared');
        i.ends = Date.now();
        for (let n = 0; n < 100 && g.instances.get('shared') === i; n++)
            await new Promise(r => setTimeout(r, 50));
        assert.ok(g.instances.get('shared').created > i.created);
        visitor.close();
    });
});

describe('a visitor\'s own controller', () => {
    const modules = [{slot: 3, type: 'colibri_relay'}, {slot: 1, type: 'colibri_pt1000'}];
    const make = (from, m = modules) => call('POST', 'api/instances', {from, body: {modules: m}});
    let id;

    it('is made of the chosen modules, without processes', async () => {
        const r = await make('192.0.2.1');
        assert.equal(r.status, 201);
        id = r.json().id;
        assert.match(id, /^[\w-]{22}$/);
        assert.equal((await call('POST', `api/instances/${id}/start`)).status, 200);
        const io = await channels(id);
        await io.until('its modules', v => 'io1.ai.2' in v && 'io3.dq' in v);
        assert.ok(!('io2.ai.1' in io.values));
        io.close();
        assert.deepEqual(readdirSync(path.join(state, 'instances', id, 'data/graphs')), []);
        const users = JSON.stringify(readFileSync(path.join(state, 'instances', id, 'conf/users.json'), 'utf8'));
        assert.match(users, /admin/);
        assert.ok(!readFileSync(path.join(state, 'instances', id, 'instance.json'), 'utf8').includes('192.0.2.1'));
    });

    it('keeps its files when it is stopped and started, also with the gateway', async () => {
        writeFileSync(path.join(state, 'instances', id, 'data/kept'), 'x');
        assert.equal((await call('POST', `api/instances/${id}/restart`)).status, 200);
        await g.close();
        await begin();
        assert.equal((await call('POST', `api/instances/${id}/start`)).json().state, 'running');
        assert.equal(readFileSync(path.join(state, 'instances', id, 'data/kept'), 'utf8'), 'x');
    });

    it('refuses modules that do not exist and more than the limits', async () => {
        for (const m of [[], [{slot: 8, type: 'colibri_relay'}], [{slot: 1, type: '../x'}], [modules[0], modules[0]], 'x', [{slot: 1, type: 'colibri_dp2'}]])
            assert.equal((await make('192.0.2.2', m)).status, 400, JSON.stringify(m));
        assert.equal((await call('POST', 'api/instances', {body: {modules, more: 'x'.repeat(5000)}})).status, 413);
        assert.equal((await make('192.0.2.1')).status, 201);
        assert.equal((await make('192.0.2.1')).status, 429);
        // One visitor has a whole IPv6 network.
        assert.equal((await make('2001:db8:1:2::1')).status, 201);
        assert.equal((await make('2001:db8:1:2:9::1')).status, 201);
        assert.equal((await make('2001:db8:1:2:ffff:1:2:3')).status, 429);
        assert.equal((await make('2001:db8:1:3::1')).status, 201);
    });

    it('is stopped without visitors, and by storing too much', async () => {
        const i = g.instances.get(id);
        i.idleSince = Date.now() - 31 * 60_000;
        for (let n = 0; n < 100 && i.state !== 'stopped'; n++)
            await new Promise(r => setTimeout(r, 50));
        assert.equal(i.state, 'stopped');
        await call('POST', `api/instances/${id}/start`);
        for (let n = 0; n < 6; n++)
            writeFileSync(path.join(state, 'instances', id, `data/big${n}`), Buffer.alloc(2 * 1048576));
        for (let n = 0; n < 100 && !i.full; n++)
            await new Promise(r => setTimeout(r, 50));
        assert.equal((await call('POST', `api/instances/${id}/start`)).status, 507);
    });

    it('is deleted by its visitor, or when its week is over', async () => {
        assert.equal((await call('DELETE', 'api/instances/shared')).status, 404);
        assert.equal((await call('DELETE', `api/instances/${id}`)).status, 200);
        assert.equal((await call('GET', `api/instances/${id}`)).status, 404);
        assert.ok(!readdirSync(path.join(state, 'instances')).includes(id));
        const other = (await make('192.0.2.77')).json().id;
        g.instances.get(other).ends = Date.now();
        for (let n = 0; n < 100 && g.instances.get(other); n++)
            await new Promise(r => setTimeout(r, 50));
        assert.equal((await call('GET', `api/instances/${other}`)).status, 404);
    });

    it('makes room by stopping an idle one, and says when it is full', async () => {
        g.config.running = 1;
        await call('POST', 'api/instances/shared/start');
        const a = (await make('192.0.2.50')).json().id;
        assert.equal((await call('POST', `api/instances/${a}/start`)).status, 200);
        assert.equal(g.instances.get('shared').state, 'stopped');
        const io = await channels(a);
        assert.equal((await call('POST', 'api/instances/shared/start')).status, 503);
        io.close();
    });

    it('nothing is left running', async () => {
        await g.close();
        assert.equal(spawnSync('pgrep', ['-f', path.basename(state)], {encoding: 'utf8'}).stdout.trim(), '');
    });
});
