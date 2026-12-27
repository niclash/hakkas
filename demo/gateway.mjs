#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-only
// The live demo of Hakkas on the web (demo/README.md): serves its pages, and passes each visitor's
// two WebSockets on to the instance they use.   node gateway.mjs [<configuration file>]
import {createHash} from 'node:crypto';
import {createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync} from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {Instances, LOGIN, Refused, SHARED} from './instances.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY = path.join(HERE, '..');

// The Hakkas Desktop package's files, or else the repository's own builds.
function programs() {
    const lib = '/usr/lib/hakkas-desktop';
    const here = {hakkas: path.join(REPOSITORY, 'build/debug/hakkas'), web: path.join(REPOSITORY, 'frontend/dist'),
        emulator: path.join(REPOSITORY, 'emulators/colibri'), emulatorPage: path.join(REPOSITORY, 'emulators/ui/dist')};
    return process.env.HAKKAS_DEMO_INSTALLED === undefined && existsSync(here.hakkas) ? here
        : {hakkas: '/usr/bin/hakkas', web: '/usr/share/hakkas/web', emulator: `${lib}/emulators/colibri`, emulatorPage: `${lib}/emulators/ui/dist`};
}

export const DEFAULTS = {
    host: '127.0.0.1', port: 8300,
    base: '/software/hakkas/demo',      // where the pages are on the site; '' for its top
    origins: ['https://currentmakers.com', 'https://www.currentmakers.com'],    // the site's; [] in a trial: the page's own
    proxied: true,                      // the last address of X-Forwarded-For is the visitor's
    state: '/var/lib/hakkas-demo',
    sandbox: true,                      // false only to try it on one's own computer
    timeZone: 'CET-1CEST,M3.5.0,M10.5.0/3',
    running: 20,                        // instances at the same time, the shared one included
    idleMinutes: 30,                    // without a visitor, before it is stopped
    tickMs: 30_000,
    shared: {hours: 2, visitors: 60},
    own: {days: 7, perAddress: 2, perDay: 6, total: 60, visitors: 10},
    limits: {memoryMB: 220, cpuPercent: 30, diskMB: 10, fileMB: 2, connectionsPerAddress: 12},
};

const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon'};

// The files under a directory by their path in it: only what is listed is ever served.
function filesOf(dir) {
    const out = new Map();
    for (const e of existsSync(dir) ? readdirSync(dir, {recursive: true, withFileTypes: true}) : [])
        if (e.isFile() && !e.name.startsWith('.')) {
            const file = path.join(e.parentPath, e.name);
            out.set(path.relative(dir, file).split(path.sep).join('/'), file);
        }
    return out;
}

// The editor connects to its page's port + 1 (02 §0), which a visitor cannot reach: in the demo's
// page a WebSocket goes to `ws` beside it instead. The messages are the same.
const REROUTE = `(() => {
const at = new URL("ws", location.href);
at.protocol = at.protocol === "https:" ? "wss:" : "ws:";
const Real = WebSocket;
window.WebSocket = class extends Real { constructor(url, protocols) { super(at.href, protocols); } };
})();`;

export async function createGateway(options = {}, log = m => console.log(m)) {
    const config = {...DEFAULTS, ...programs(), ...options};
    for (const k of ['shared', 'own', 'limits'])
        config[k] = {...DEFAULTS[k], ...options[k]};
    const base = config.base;
    mkdirSync(config.state, {recursive: true, mode: 0o700});

    const {loadCatalog} = await import(pathToFileURL(path.join(config.emulator, 'dist/catalog.js')).href);
    const catalog = await loadCatalog([path.join(config.emulator, 'data')], {fine() {}, info() {}, warn: log, error: log});
    const instances = new Instances(config, log);

    const pages = filesOf(path.join(HERE, 'pages')), editor = filesOf(config.web), emulator = filesOf(config.emulatorPage);
    for (const page of [editor, emulator])      // of a hakkas-desktop from before 2026-12-27
        if (/(src|href)="\/[^/]/.test(readFileSync(page.get('index.html'), 'utf8')))
            throw new Error('The installed hakkas-desktop is too old for the demo: its pages work only at the top of a server.');
    const editorPage = readFileSync(editor.get('index.html'), 'utf8').replace(/<head>/, `<head>\n<script>${REROUTE}</script>`);

    pages.set('favicon.ico', editor.get('favicon.ico'));
    // The emulator's page without what a visitor has no use for: emulator.css, by the kind of instance.
    const emulatorHtml = readFileSync(emulator.get('index.html'), 'utf8');
    const emulatorPage = kind => emulatorHtml.replace('<html', `<html data-demo="${kind}"`)
        .replace('</head>', '<link rel="stylesheet" href="../../../emulator.css">\n</head>');

    // Scripts from the demo's own files only, and the two in the editor's page.
    const hashes = [...editorPage.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
    const sockets = config.origins.length > 0 ? config.origins.map(o => o.replace(/^http/, 'ws')).join(' ') : 'ws: wss:';
    const CSP = `default-src 'self'; script-src 'self' ${hashes.join(' ')}; style-src 'self' 'unsafe-inline'; `
        + `img-src 'self' data: blob: https://currentmakers.com; connect-src 'self' ${sockets} https://currentmakers.com; `
        + `object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;

    // ---- The boards -------------------------------------------------------------------------------

    const kinds = {modules: catalog.modules, carriers: catalog.carriers, comm: catalog.comm, mcu: catalog.mcu};
    const boards = new Map(), pictures = new Map();
    for (const [kind, map] of Object.entries(kinds))
        for (const [type, {def, dir}] of map)
            if (def.render?.copy !== undefined) {
                const file = path.join(dir, def.render.copy);
                boards.set(`${kind}/${type}/${def.render.copy}`, file);
                pictures.set(type + path.extname(file).toLowerCase(), file);
            }
    const pictureOf = (kind, def) => def.render?.copy && `boards/${kind}/${def.type}/${def.render.copy}`;
    const carrier = catalog.carriers.get('colibri_8').def;
    const usable = [...catalog.modules.values()].map(e => e.def).filter(d => d.channels.length > 0 && !/planned/.test(d.description ?? ''));
    const mcu = catalog.mcu.get('colibri_mcu6')?.def, ethernet = catalog.comm.get('colibri_ethernet')?.def;
    const parts = {
        carrier: {name: carrier.name, slots: carrier.slots, picture: pictureOf('carriers', carrier), places: carrier.places.slots,
            fixed: [[carrier.places.mcu, mcu, 'mcu'], [carrier.places.comm?.[0], ethernet, 'comm']]
                .filter(([at, def]) => at && def).map(([{x, y, w, h}, def, kind]) => ({x, y, w, h, picture: pictureOf(kind, def)}))},
        modules: usable.map(d => ({type: d.type, name: d.name.replace(/^Colibri /, ''), description: d.description, picture: pictureOf('modules', d),
            // What it is for: its group in the list.
            group: d.channels.some(c => c.direction === 'output' && !/^(dir|three_wire)$/.test(c.id)) && d.channels.some(c => c.direction === 'input' && c.id !== 'fault') ? 'both'
                : d.channels.some(c => c.direction === 'output' && c.id !== 'three_wire') ? 'output' : 'input'})),
    };

    function modulesOf(body) {
        const list = body?.modules;
        if (!Array.isArray(list) || list.length > carrier.slots)
            throw new Refused(400, 'Expected a list of modules.');
        const taken = new Set();
        const out = list.map(m => {
            if (!Number.isInteger(m?.slot) || m.slot < 1 || m.slot > carrier.slots || taken.has(m.slot) || !usable.some(d => d.type === m.type))
                throw new Refused(400, 'Unknown module or slot.');
            taken.add(m.slot);
            return {slot: m.slot, type: m.type};
        });
        if (out.length === 0)
            throw new Refused(400, 'Put at least one module in a slot.');
        return out.sort((a, b) => a.slot - b.slot);
    }

    // ---- Requests ---------------------------------------------------------------------------------

    // The visitor's address; of IPv6 the network, as one visitor has all of it.
    function addressOf(req) {
        let a = config.proxied ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() : '';
        a = (a || req.socket.remoteAddress || '').replace(/^::ffff:(?=\d+\.)/, '');
        if (!net.isIPv6(a))
            return a;
        const [head, tail = ''] = a.split('%')[0].split('::');
        const left = head.split(':').filter(Boolean), right = tail.split(':').filter(Boolean);
        const all = a.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
        return all.slice(0, 4).map(x => parseInt(x, 16).toString(16)).join(':') + '::/64';
    }
    // A loopback address for each visitor's, never 127.0.0.x.
    function loopback(address) {
        const h = createHash('sha256').update(address).digest();
        return `127.${1 + h[0] % 254}.${h[1]}.${1 + h[2] % 254}`;
    }
    // From the demo's own pages, not another site's.
    function ownOrigin(req) {
        const o = req.headers.origin;
        return o !== undefined && (config.origins.length > 0 ? config.origins.includes(o)
            : o.replace(/^https?:\/\//, '') === req.headers.host);
    }

    function send(res, status, type, body, more = {}) {
        res.writeHead(status, {'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'same-origin', 'Content-Security-Policy': CSP, 'Cache-Control': 'no-store', ...more});
        res.end(body);
    }
    const reply = (res, status, v) => send(res, status, 'application/json', JSON.stringify(v));

    function sendFile(req, res, file, cache) {
        if (file === undefined)
            return send(res, 404, 'text/plain; charset=utf-8', 'Not found\n');
        const st = statSync(file), tag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
        const headers = {'Cache-Control': cache ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: tag,
            'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': CSP};
        if (req.headers['if-none-match'] === tag)
            return void res.writeHead(304, headers).end();
        res.writeHead(200, {...headers, 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': st.size});
        if (req.method === 'HEAD')
            return void res.end();
        createReadStream(file).on('error', () => res.destroy()).pipe(res);
    }

    const body = req => new Promise((resolve, reject) => {
        let text = '';
        req.setEncoding('utf8');
        req.on('data', d => {
            text += d;
            if (text.length > 4096)
                reject(new Refused(413, 'Too long.'));
        });
        req.on('end', () => {
            try {
                resolve(JSON.parse(text || '{}'));
            } catch {
                reject(new Refused(400, 'Not JSON.'));
            }
        });
        req.on('error', reject);
    });

    const facts = (i, address) => ({
        kind: i.kind, state: i.state, now: Date.now(), ends: i.ends, created: i.created, modules: i.modules, full: i.full === true,
        others: instances.others(i, address), login: LOGIN,
    });

    function find(id) {
        const i = instances.get(id);
        if (i === undefined)
            throw new Refused(404, 'This controller is gone: each lasts a week. You can make a new one.');
        return i;
    }

    async function api(req, res, parts_) {
        const [what, id, action] = parts_, address = addressOf(req), read = req.method === 'GET';
        if (!read && !ownOrigin(req))
            throw new Refused(403, 'Not from this page.');
        if (what === 'parts' && read)
            return reply(res, 200, {...parts, own: config.own, shared: config.shared});
        if (what === 'instances' && id === undefined && req.method === 'POST')
            return reply(res, 201, {id: instances.create(modulesOf(await body(req)), address).id});
        if (what === 'instances' && id !== undefined) {
            const i = find(id);
            if (action === undefined && read)
                return reply(res, 200, facts(i, address));
            if (action === 'start' && req.method === 'POST')
                return reply(res, 200, facts(await instances.start(i), address));
            if (action === 'reset' && req.method === 'POST' && id === SHARED) {
                if (instances.others(i, address) > 0)
                    throw new Refused(409, 'Someone else is using it too.');
                return reply(res, 200, facts(await instances.reset(), address));
            }
            if (action === 'restart' && req.method === 'POST' && id !== SHARED) {
                await instances.stop(i);
                return reply(res, 200, facts(await instances.start(i), address));
            }
            if (action === undefined && req.method === 'DELETE' && id !== SHARED) {
                await instances.remove(i);
                return reply(res, 200, {});
            }
        }
        throw new Refused(404, 'Not found.');
    }

    async function serve(req, res) {
        const url = new URL(req.url, 'http://demo');
        if (url.pathname === base && base !== '')
            return void res.writeHead(301, {Location: base + '/'}).end();
        if (!url.pathname.startsWith(base + '/'))
            throw new Refused(404, 'Not found.');
        const at = decodeURIComponent(url.pathname.slice(base.length + 1)), [first, id, view, ...rest] = at.split('/');
        if (first === 'api')
            return api(req, res, at.split('/').slice(1));
        if (req.method !== 'GET' && req.method !== 'HEAD')
            throw new Refused(405, 'Not that.');
        if (at === '')
            return sendFile(req, res, pages.get('index.html'));
        if (first === 'boards')
            return sendFile(req, res, boards.get(at.slice('boards/'.length)));
        if (first !== 'i')
            return sendFile(req, res, pages.get(at));
        if (view === '')            // …/i/<id>/: also of one that is gone, which it says
            return sendFile(req, res, pages.get('instance.html'));
        const file = rest.join('/');
        if (view === 'editor') {
            if (file === '')
                return send(res, 200, TYPES['.html'], editorPage);
            if (file.startsWith('environment/pictures/'))
                return sendFile(req, res, pictures.get(file.slice('environment/pictures/'.length)));
            return sendFile(req, res, editor.get(file), file.startsWith('assets/'));
        }
        if (view === 'emulator')
            return file === '' ? send(res, 200, TYPES['.html'], emulatorPage(id === SHARED ? 'shared' : 'own'))
                : file.startsWith('assets/') ? sendFile(req, res, boards.get(file.slice('assets/'.length)))
                : sendFile(req, res, emulator.get(file), file.startsWith('ui/'));
        throw new Refused(404, 'Not found.');
    }

    const server = http.createServer((req, res) => {
        serve(req, res).catch(e => {
            if (!(e instanceof Refused || e instanceof URIError))
                log(`${req.method}: ${e.stack}`);
            if (res.headersSent)
                return res.destroy();
            reply(res, e.status ?? (e instanceof URIError ? 400 : 500), {error: e instanceof Refused ? e.message : 'Something went wrong.'});
        });
    });
    server.headersTimeout = 15_000;
    server.requestTimeout = 30_000;

    // …/i/<id>/editor/ws and …/i/<id>/emulator/control: the instance answers the upgrade itself.
    async function upgrade(req, socket, head) {
        const m = /^\/i\/([\w-]+)\/(editor\/ws|emulator\/control)$/.exec(new URL(req.url, 'http://demo').pathname.slice(base.length));
        if (m === null || !req.url.startsWith(base))
            throw new Refused(404, 'Not found');
        if (!ownOrigin(req))
            throw new Refused(403, 'Forbidden');
        const address = addressOf(req), i = await instances.start(find(m[1]));
        if (socket.destroyed)
            return;
        if (!instances.enter(i, socket, address))
            throw new Refused(503, 'Too many connections');
        const toEditor = m[2] === 'editor/ws';
        const to = net.connect(path.join(i.gate, toEditor ? 'editor.sock' : 'emulator.sock'));
        to.on('error', () => socket.destroy()).on('close', () => socket.destroy());
        socket.on('close', () => to.destroy());
        const keep = ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions']
            .filter(h => req.headers[h] !== undefined).map(h => `${h}: ${req.headers[h]}\r\n`).join('');
        to.write((toEditor ? loopback(address) + '\n' : '')
            + `GET ${toEditor ? '/' : '/control'} HTTP/1.1\r\nHost: 127.0.0.1:${toEditor ? i.editorPort + 1 : i.emulatorPort}\r\n`
            + (toEditor ? `Origin: http://127.0.0.1:${i.editorPort}\r\n` : '')
            + `Connection: Upgrade\r\nUpgrade: websocket\r\n${keep}\r\n`);
        to.write(head);
        socket.setTimeout(0);
        socket.setKeepAlive(true, 60_000);
        socket.pipe(to).pipe(socket);
    }
    server.on('upgrade', (req, socket, head) => {
        socket.on('error', () => socket.destroy());
        upgrade(req, socket, head).catch(e => {
            if (!(e instanceof Refused))
                log(`upgrade: ${e.stack}`);
            socket.end(`HTTP/1.1 ${e.status ?? 500} ${http.STATUS_CODES[e.status ?? 500]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
        });
    });

    return {
        config, instances, server,
        listen: () => new Promise((resolve, reject) => server.once('error', reject)
            .listen(config.port, config.host, () => resolve(server.address().port))),
        close: async () => {
            server.close();
            server.closeAllConnections();
            await instances.close();
        },
    };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const gateway = await createGateway(process.argv[2] === undefined ? {} : JSON.parse(readFileSync(process.argv[2], 'utf8')));
    console.log(`the live demo is at http://${gateway.config.host}:${await gateway.listen()}${gateway.config.base}/`);
    for (const signal of ['SIGINT', 'SIGTERM'])
        process.once(signal, () => void gateway.close().then(() => process.exit(0)));
}
