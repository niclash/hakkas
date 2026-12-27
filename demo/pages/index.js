// SPDX-License-Identifier: GPL-2.0-only
// The demo's first page: the way to the shared controller, and the builder of one's own.
import {forget, known, remember} from './mine.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children);
    return e;
};

const parts = await (await fetch('api/parts')).json();
$('hours').textContent = parts.shared.hours;
$('days').textContent = parts.own.days;

// ---- The builder ---------------------------------------------------------------------------------

const slots = Array(parts.carrier.slots + 1).fill(undefined);      // by number, from 1: a module type
let chosen = 1;
const moduleOf = type => parts.modules.find(m => m.type === type);
const place = (e, r) => {
    for (const [k, v] of [['left', r.x], ['top', r.y], ['width', r.w], ['height', r.h]])
        e.style[k] = `${v * 100}%`;
    return e;
};
const face = m => m.picture ? el('img', {src: m.picture, alt: '', draggable: false}) : el('span', {className: 'blank', textContent: m.name});

function put(slot, type) {
    slots[slot] = type;
    if (type !== undefined) {
        const next = [...Array(parts.carrier.slots).keys()].map(i => (slot + i) % parts.carrier.slots + 1).find(s => slots[s] === undefined);
        chosen = next ?? slot;
    } else {
        chosen = slot;
    }
    draw();
}

function draw() {
    const board = $('board');
    board.replaceChildren(el('img', {src: parts.carrier.picture, alt: `${parts.carrier.name}, seen from above`, draggable: false}),
        ...parts.carrier.fixed.map(f => place(el('div', {className: 'fixed'}, el('img', {src: f.picture, alt: ''})), f)));
    for (const p of parts.carrier.places) {
        const type = slots[p.slot], m = type && moduleOf(type);
        const b = el('button', {className: `slot${m ? ' filled' : ''}${p.slot === chosen ? ' chosen' : ''}`, title: m ? `Slot ${p.slot}: ${m.name}, ${m.description}` : `Slot ${p.slot}: empty`},
            ...(m ? [face(m)] : []), el('span', {className: 'slot-number', textContent: p.slot}));
        b.setAttribute('aria-label', b.title);
        b.setAttribute('aria-pressed', String(p.slot === chosen));
        b.dataset.slot = p.slot;
        b.onclick = () => {
            chosen = p.slot;
            draw();
            $('board').querySelector(`[data-slot="${p.slot}"]`).focus();
        };
        b.ondragover = e => e.preventDefault();
        b.ondrop = e => {
            e.preventDefault();
            const type = e.dataTransfer.getData('text/plain');
            if (moduleOf(type))
                put(p.slot, type);
        };
        board.append(place(b, p));
    }
    const m = slots[chosen] && moduleOf(slots[chosen]), n = slots.filter(Boolean).length;
    $('hint').replaceChildren(m ? `Slot ${chosen}: ${m.name}, ${m.description}. ` : `Slot ${chosen} is empty: choose a module for it.`);
    if (m)
        $('hint').append(el('button', {className: 'link', textContent: 'Take it out', onclick: () => put(chosen, undefined)}));
    $('launch').disabled = n === 0;
    $('clear').disabled = n === 0;
}

const GROUPS = {input: 'Inputs', output: 'Outputs', both: 'Inputs and outputs'};
for (const [group, title] of Object.entries(GROUPS)) {
    const list = parts.modules.filter(m => m.group === group).sort((a, b) => a.name.localeCompare(b.name));
    $('modules').append(el('h3', {textContent: title}), el('div', {className: 'cards'}, ...list.map(m => {
        const b = el('button', {className: 'module', draggable: true, onclick: () => put(chosen, m.type)},
            el('span', {className: 'face'}, face(m)), el('span', {}, el('strong', {textContent: m.name}), el('span', {className: 'small', textContent: m.description})));
        b.ondragstart = e => e.dataTransfer.setData('text/plain', m.type);
        return b;
    })));
}

$('clear').onclick = () => {
    slots.fill(undefined);
    chosen = 1;
    draw();
};
$('suggest').onclick = () => {
    ['pt1000', 'aiv', 'dio1', 'aqv', 'relay', 'fet'].forEach((t, i) => slots[i + 1] = `colibri_${t}`);
    slots[7] = undefined;
    chosen = 7;
    draw();
};
$('launch').onclick = async () => {
    const button = $('launch'), text = button.textContent, modules = slots.flatMap((type, slot) => type ? [{slot, type}] : []);
    button.disabled = true;
    button.textContent = 'Starting…';
    $('problem').hidden = true;
    try {
        const r = await fetch('api/instances', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({modules})});
        const answer = await r.json();
        if (!r.ok)
            throw new Error(answer.error);
        remember(answer.id, modules.map(m => moduleOf(m.type).name));
        location.href = `i/${answer.id}/`;
    } catch (e) {
        $('problem').textContent = e instanceof TypeError ? 'The demo does not answer. Please try again in a while.' : e.message;
        $('problem').hidden = false;
        button.disabled = false;
        button.textContent = text;
    }
};
draw();
// Back from the controller, by the browser's button: as it was, not "Starting…".
addEventListener('pageshow', e => e.persisted && location.reload());

// ---- The visitor's own ---------------------------------------------------------------------------

for (const {id, modules} of known()) {
    const r = await fetch(`api/instances/${id}`).catch(() => undefined);
    if (r === undefined)
        continue;
    if (!r.ok) {
        if (r.status === 404)
            forget(id);
        continue;
    }
    const {ends, now} = await r.json(), days = Math.max(1, Math.round((ends - now) / 86400_000));
    $('mine').append(el('li', {}, el('a', {href: `i/${id}/`, textContent: 'Your Colibri 8'}), ` with ${modules.join(', ')}`,
        el('span', {className: 'small', textContent: `, ${days} day${days === 1 ? '' : 's'} left`})));
    $('mine').hidden = false;
}
