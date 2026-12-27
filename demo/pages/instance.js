// SPDX-License-Identifier: GPL-2.0-only
// An instance's page: the editor and the emulator's page side by side, the login, and the time left.
import {forget} from './mine.js';

const $ = id => document.getElementById(id);
const id = location.pathname.split('/').at(-2), api = `../../api/instances/${id}`;
const post = action => fetch(`${api}/${action}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});

const TIPS = {
    shared: `<h2>Three programs are running</h2>
<p>Log in on the left. The controller's inputs and outputs are on the right: move a slider there, or tick a box, and follow
the value into the program. Open a program, right-click its canvas and choose <em>Watch all connections</em> to see the values.</p>
<dl>
<dt>Stairwell Light</dt><dd>Tick <b>io3-di[1]</b>, the push button: the light, <b>io6-dq[1]</b>, is on for 15 seconds. Untick and tick for more.
Raise the daylight, <b>io2-ai[1]</b>, over 3 V, and it stays off. Then make it 5 seconds: change the <em>15</em> in the program.</dd>
<dt>Room Heating</dt><dd>The knob, <b>io2-ai[2]</b>, asks for 15 to 25 °C. Watch the valve, <b>io4-aq[1]</b>, follow the room's temperature.
Open the window with <b>io3-di[2]</b>.</dd>
<dt>Pump Station</dt><dd>The tank, <b>io7-ai[1]</b>, fills and empties by itself. The pump, <b>io6-dq[2]</b>, starts at 85 % and stops at 35 %.
Over 95 % the alarm lamp, <b>io6-dq[3]</b>, lights: acknowledge it with <b>io3-di[3]</b>.</dd>
</dl>
<p>Then make a process of your own with <em>New…</em>, or add a block to one of these. Anything goes: it all starts afresh by itself.</p>`,
    own: `<h2>Your first program</h2>
<ol>
<li>Log in on the left. You are its administrator.</li>
<li><em>New…</em> makes an empty process. Drag blocks from the list onto the canvas, and draw from an output's dot to an input's.</li>
<li>Right-click a block's port and choose <em>Bind to environment…</em> to connect it to one of the controller's channels.</li>
<li>Start the process, and set the inputs on the right: its outputs show there too.</li>
<li><b>Save</b> the process to keep it. A controller without visitors is stopped after a while, and starts again from what was saved.</li>
</ol>
<p>Other modules? Change them under <em>Settings</em> on the right, <em>Persist</em>, and then <em>Restart</em> at the top.</p>
<p>The <a href="https://currentmakers.com/software/hakkas/manual/" target="_blank" rel="noopener">User's Manual</a> builds a thermostat step by step.</p>`,
};

let shown, ends = 0, skew = 0;
function message(text) {
    $('message').textContent = text;
    $('message').hidden = text === '';
}

function show(facts) {
    skew = facts.now - Date.now();
    ends = facts.ends;
    const shared = facts.kind === 'shared';
    $('title').textContent = shared ? 'Shared Colibri 8' : 'Your Colibri 8';
    $('again').hidden = !shared || facts.others > 0;
    $('delete').hidden = $('restart').hidden = shared;
    $('login').hidden = false;
    const [user, password] = $('login').querySelectorAll('button');
    user.textContent = facts.login.user;
    password.textContent = facts.login.password;
    $('time').dataset.others = shared && facts.others > 0 ? `, ${facts.others} other${facts.others === 1 ? '' : 's'} here` : '';
    if (shown !== facts.created) {      // the first time, or it started afresh
        $('tips').innerHTML = TIPS[facts.kind];
        const again = shown !== undefined;
        shown = facts.created;
        for (const v of ['editor', 'emulator'])
            if (again)
                $(v).contentWindow.location.replace(`${v}/`);
            else
                $(v).src = `${v}/`;
        $('frames').hidden = false;
        message('');
        if (again) {
            message('The controller has started afresh. Log in again.');
            setTimeout(() => message(''), 8000);
        }
    }
}

function tick() {
    if (ends === 0)
        return;
    const min = Math.max(0, Math.ceil((ends - Date.now() - skew) / 60_000)), shared = $('title').textContent.startsWith('Shared');
    const time = min >= 2880 ? `${Math.round(min / 1440)} days` : min >= 120 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
    $('time').textContent = (shared ? `starts afresh in ${time}` : `kept for ${time}`) + $('time').dataset.others;
}

async function ask(request) {
    try {
        const r = await request, answer = await r.json();
        if (r.ok) {
            if (answer.state !== 'running' && shown !== undefined)
                return ask(post('start'));
            show(answer);
        } else {
            if (r.status === 404 && id !== 'shared') {
                forget(id);
                $('frames').hidden = true;
                shown = undefined;
            }
            message(answer.error);
        }
    } catch {
        message('The demo does not answer. Trying again…');
    }
    tick();
}

// ---- The controls --------------------------------------------------------------------------------

$('again').onclick = () => confirm('Put the shared controller back as it was at first? All changes are lost.') && ask(post('reset'));
$('restart').onclick = () => confirm('Restart the controller? What was not saved is lost.') && ask(post('restart'));
$('delete').onclick = async () => {
    if (!confirm('Delete this controller and all that is on it?'))
        return;
    await fetch(api, {method: 'DELETE'});
    forget(id);
    location.href = '../../';
};
for (const b of document.querySelectorAll('.copy'))
    b.onclick = async () => {
        await navigator.clipboard?.writeText(b.textContent).catch(() => {});
        b.classList.add('copied');
        setTimeout(() => b.classList.remove('copied'), 700);
    };
const tips = open => {
    $('tips').hidden = !open;
    $('try').setAttribute('aria-expanded', String(open));
};
$('try').onclick = () => tips($('tips').hidden);

const views = [...document.querySelectorAll('[data-view]')];
function view(v) {
    document.body.dataset.view = v;
    for (const b of views)
        b.setAttribute('aria-pressed', String(b.dataset.view === v));
}
for (const b of views)
    b.onclick = () => view(b.dataset.view);
view(innerWidth < 1100 ? 'editor' : 'both');

const divider = $('divider');
const width = percent => $('frames').style.setProperty('--editor', `${Math.min(80, Math.max(20, percent))}%`);
let at = (1 - 545 / innerWidth) * 100;
divider.onpointerdown = e => {
    divider.setPointerCapture(e.pointerId);
    document.body.classList.add('dragging');        // or the frames would take the pointer
};
divider.onpointermove = e => divider.hasPointerCapture(e.pointerId) && width(at = e.clientX / innerWidth * 100);
divider.onpointerup = divider.onpointercancel = () => document.body.classList.remove('dragging');
divider.onkeydown = e => {
    const by = {ArrowLeft: -3, ArrowRight: 3}[e.key];
    if (by !== undefined)
        width(at = Math.min(80, Math.max(20, at + by)));
};

await ask(post('start'));
setInterval(tick, 5000);
setInterval(() => document.visibilityState === 'visible' && ask(shown === undefined ? post('start') : fetch(api)), 10_000);
