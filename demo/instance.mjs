// SPDX-License-Identifier: GPL-2.0-only
// One instance of the live demo, inside its sandbox (demo/README.md): the Colibri emulator in this
// process, and hakkas as its child. The sandbox has no network, so the gateway reaches the two
// WebSockets through Unix sockets in <gate>, passed on to their ports here:
//   editor.sock    its first line is the loopback address to connect from: one for each visitor's
//                  address, so that hakkas' limits on failed logins count for each on its own
//   emulator.sock
// Prints "ready <hakkas' port> <the emulator's port>". The end of its standard input stops it.
import {spawn} from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const o = JSON.parse(process.argv[2]);      // {hakkas, emulator, gate, conf, data, library, environment, pictures}
const load = file => import(pathToFileURL(path.join(o.emulator, 'dist', file)).href);
const [{runEmulator}, {createLogger}] = [await load('emulator.js'), await load('log.js')];

const stop = new AbortController();
process.stdin.on('end', () => stop.abort()).on('error', () => stop.abort()).resume();
process.on('SIGTERM', () => stop.abort());

// A free port whose next one is free too, from the usual one: the sandbox has all of them.
const isFree = port => new Promise(resolve => {
    const s = net.createServer().once('error', () => resolve(false));
    s.listen({port, host: '127.0.0.1', exclusive: true}, () => s.close(() => resolve(true)));
});
async function freePort(from) {
    for (let p = from; p < 65000; p += 2)
        if (await isFree(p) && await isFree(p + 1))
            return p;
    throw new Error('no free port');
}
const answers = port => new Promise(resolve => {
    const s = net.connect({port, host: '127.0.0.1'}, () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
});
async function until(port, failed) {
    while (!await answers(port)) {
        if (stop.signal.aborted || failed())
            throw new Error('stopped while starting');
        await new Promise(r => setTimeout(r, 30));
    }
}

function pass(name, port, addressed) {
    const server = net.createServer(client => {
        client.on('error', () => client.destroy());
        const connect = (rest, localAddress) => {
            const to = net.connect({port, host: '127.0.0.1', ...(localAddress && {localAddress})});
            to.on('error', () => client.destroy()).on('close', () => client.destroy());
            client.on('close', () => to.destroy());
            to.write(rest);
            client.pipe(to).pipe(client);
        };
        if (!addressed)
            return connect(Buffer.alloc(0));
        client.once('data', first => {
            const end = first.indexOf(10), address = first.toString('latin1', 0, end);
            if (end < 0 || !/^127(\.\d{1,3}){3}$/.test(address))
                return client.destroy();
            connect(first.subarray(end + 1), address);
        });
    });
    return new Promise((resolve, reject) => server.once('error', reject).listen(path.join(o.gate, name), resolve));
}

const editor = await freePort(8080), page = await freePort(8090);
let hakkas, code = 0;
const emulator = runEmulator({
    library: o.library, plugins: [], socket: path.join(o.gate, 'environment.sock'), controlSocket: path.join(o.gate, 'control.sock'),
    httpPort: page, mcu: 'colibri_mcu6', pictures: o.pictures, seed: undefined, logLevel: 'warn', environment: o.environment,
}, createLogger('warn'), stop.signal).catch(e => {
    console.error(`emulator: ${e.message}`);
    code = 1;
    stop.abort();
});
try {
    await until(page, () => false);
    hakkas = spawn(o.hakkas, ['--warn', '--confdir', o.conf, '--basedir', o.data, 'run', '--port', String(editor)],
        {stdio: ['ignore', 'inherit', 'inherit']});
    let ended = false;
    hakkas.on('error', () => { ended = true; stop.abort(); });
    hakkas.on('exit', () => { ended = true; stop.abort(); });
    await until(editor + 1, () => ended);
    await pass('editor.sock', editor + 1, true);
    await pass('emulator.sock', page, false);
    console.log(`ready ${editor} ${page}`);
    if (!stop.signal.aborted)
        await new Promise(r => stop.signal.addEventListener('abort', r, {once: true}));
    if (!ended) {
        const exit = new Promise(r => hakkas.once('exit', r));
        hakkas.kill('SIGTERM');
        await Promise.race([exit, new Promise(r => setTimeout(r, 3000))]);
    }
} catch (e) {
    console.error(e.message);
    code = 1;
}
stop.abort();
await emulator;
hakkas?.kill('SIGKILL');
process.exit(code);
