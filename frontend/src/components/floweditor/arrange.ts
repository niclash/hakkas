// SPDX-License-Identifier: GPL-2.0-only
// "Arrange blocks" (06 §4.4): the blocks in columns, their signals running left to right, with few
// crossings and lines as level as they can be. Kept free of Rete so that it can be unit tested.
//
// The usual steps of a layered layout: each block right of all that feed it (a loop is cut where
// it closes), an order in each column that crosses few lines, then heights that put each block
// level with what it is connected to. A line past a column takes a place in it, so that room is
// left for it. Parts of the process without a connection between them are put below one another.

import type {Position} from "./value-position";

export interface Block {
    id: string;
    width: number;
    height: number;
    left: number;           // the room its fixed values take left of it (06 §4.3)
}

// A connection; its ends' heights are below their blocks' tops.
export interface Line {
    from: string;
    to: string;
    fromY: number;
    toY: number;
}

const COLUMN_GAP = 120, ROW_GAP = 48, LINE_GAP = 24, PART_GAP = 96;
const ORDER_ROUNDS = 12, HEIGHT_ROUNDS = 16;

// A block in its column, or the place of a line that passes it (no `block`).
interface Item {
    block?: Block;
    height: number;
    y: number;
    index: number;                                              // in its column
    before: End[];                                              // its lines to the column on the left
    after: End[];                                               // and on the right
}

// One end of a line between neighbouring columns: the item at the other end, and both heights.
interface End {
    item: Item;
    y: number;              // on the other item
    own: number;            // on this one
}

export function arrangeBlocks(blocks: Block[], lines: Line[]): Map<string, Position> {
    const at = new Map<string, Position>();
    const known = new Set(blocks.map(b => b.id));
    const valid = lines.filter(l => l.from !== l.to && known.has(l.from) && known.has(l.to));
    const parts = connectedParts(blocks, valid);
    let top = 0, widest = 1200;
    for (const part of parts.filter(p => p.length > 1)) {
        const ids = new Set(part.map(b => b.id));
        const size = arrangePart(part, valid.filter(l => ids.has(l.from)), top, at);
        top += size.height + PART_GAP;
        widest = Math.max(widest, size.width);
    }
    // Blocks without any connection: in rows, below.
    let x = 0, row = 0;
    for (const [b] of parts.filter(p => p.length === 1)) {
        if (x > 0 && x + b.left + b.width > widest) {
            top += row + ROW_GAP;
            x = row = 0;
        }
        at.set(b.id, {x: x + b.left, y: top});
        x += b.left + b.width + COLUMN_GAP;
        row = Math.max(row, b.height);
    }
    return at;
}

// The blocks that are connected to one another, in the blocks' order.
function connectedParts(blocks: Block[], lines: Line[]): Block[][] {
    const near = new Map(blocks.map(b => [b.id, [] as string[]]));
    for (const l of lines) {
        near.get(l.from)!.push(l.to);
        near.get(l.to)!.push(l.from);
    }
    const part = new Map<string, number>();
    let count = 0;
    for (const b of blocks) {
        if (part.has(b.id))
            continue;
        const todo = [b.id];
        part.set(b.id, count);
        while (todo.length > 0)
            for (const n of near.get(todo.pop()!)!)
                if (!part.has(n)) {
                    part.set(n, count);
                    todo.push(n);
                }
        count++;
    }
    const parts: Block[][] = Array.from({length: count}, () => []);
    blocks.forEach(b => parts[part.get(b.id)!].push(b));
    return parts;
}

function arrangePart(blocks: Block[], lines: Line[], top: number, at: Map<string, Position>) {
    const forward = cutLoops(blocks, lines);
    const columns = makeColumns(blocks, forward, columnNumbers(blocks, forward));
    orderColumns(columns);
    setHeights(columns);
    const highest = Math.min(...columns.flat().map(i => i.y));
    let x = 0, bottom = 0;
    for (const column of columns) {
        const placed = column.filter(i => i.block !== undefined);
        const left = Math.max(...placed.map(i => i.block!.left)), width = Math.max(...placed.map(i => i.block!.width));
        for (const i of placed) {
            const y = Math.round(top + i.y - highest);
            at.set(i.block!.id, {x: Math.round(x + left), y});
            bottom = Math.max(bottom, y + i.height);
        }
        x += left + width + COLUMN_GAP;
    }
    return {width: x - COLUMN_GAP, height: bottom - top};
}

// The lines with every loop cut: one that closes a loop is turned round.
function cutLoops(blocks: Block[], lines: Line[]): Line[] {
    const from = new Map(blocks.map(b => [b.id, [] as Line[]]));
    const fed = new Set(lines.map(l => l.to));
    lines.forEach(l => from.get(l.from)!.push(l));
    const state = new Map<string, "open" | "done">();
    const result: Line[] = [];
    // From the blocks that nothing feeds first: a loop is then cut where the signal comes back.
    for (const start of [...blocks.filter(b => !fed.has(b.id)), ...blocks]) {
        if (state.has(start.id))
            continue;
        const path = [{id: start.id, next: 0}];
        state.set(start.id, "open");
        while (path.length > 0) {
            const here = path[path.length - 1], l = from.get(here.id)![here.next++];
            if (l === undefined) {
                state.set(here.id, "done");
                path.pop();
            } else if (state.get(l.to) === "open") {
                result.push({from: l.to, to: l.from, fromY: l.toY, toY: l.fromY});
            } else {
                result.push(l);
                if (!state.has(l.to)) {
                    state.set(l.to, "open");
                    path.push({id: l.to, next: 0});
                }
            }
        }
    }
    return result;
}

// Each block's column: right of all that feed it; one that nothing feeds next to the first it feeds.
function columnNumbers(blocks: Block[], lines: Line[]): Map<string, number> {
    const column = new Map(blocks.map(b => [b.id, 0]));
    const waiting = new Map(blocks.map(b => [b.id, 0]));
    lines.forEach(l => waiting.set(l.to, waiting.get(l.to)! + 1));
    const sources = blocks.filter(b => waiting.get(b.id) === 0).map(b => b.id);
    const from = new Map(blocks.map(b => [b.id, lines.filter(l => l.from === b.id)]));
    const ready = [...sources];
    for (let i = 0; i < ready.length; i++)
        for (const l of from.get(ready[i])!) {
            column.set(l.to, Math.max(column.get(l.to)!, column.get(ready[i])! + 1));
            waiting.set(l.to, waiting.get(l.to)! - 1);
            if (waiting.get(l.to) === 0)
                ready.push(l.to);
        }
    for (const id of sources)
        column.set(id, Math.min(...from.get(id)!.map(l => column.get(l.to)!)) - 1);
    return column;
}

function makeColumns(blocks: Block[], lines: Line[], column: Map<string, number>): Item[][] {
    const first = Math.min(...column.values());
    const columns: Item[][] = Array.from({length: Math.max(...column.values()) - first + 1}, () => []);
    const add = (c: number, height: number, block?: Block): Item => {
        const item = {block, height, y: 0, index: columns[c].length, before: [], after: []};
        columns[c].push(item);
        return item;
    };
    const items = new Map(blocks.map(b => [b.id, add(column.get(b.id)! - first, b.height, b)]));
    const join = (a: Item, aY: number, b: Item, bY: number) => {
        a.after.push({item: b, y: bY, own: aY});
        b.before.push({item: a, y: aY, own: bY});
    };
    for (const l of lines) {
        let item = items.get(l.from)!, y = l.fromY;
        for (let c = column.get(l.from)! - first + 1; c < column.get(l.to)! - first; c++) {
            const pass = add(c, 0);
            join(item, y, pass, 0);
            [item, y] = [pass, 0];
        }
        join(item, y, items.get(l.to)!, l.toY);
    }
    return columns;
}

// ---- The order in the columns ------------------------------------------------------------------

const renumber = (column: Item[]) => column.forEach((item, i) => item.index = i);

// Where a line's end is in its column: the item's place, and how far down the item.
const place = (item: Item, y: number) => item.index + (item.height > 0 ? y / item.height : 0.5) * 0.9;

function crossings(columns: Item[][]): number {
    let n = 0;
    for (const column of columns) {
        const ends = column.flatMap(i => i.after.map(e => [place(i, e.own), place(e.item, e.y)]));
        for (let i = 0; i < ends.length; i++)
            for (let j = 0; j < i; j++)
                if ((ends[i][0] - ends[j][0]) * (ends[i][1] - ends[j][1]) < 0)
                    n++;
    }
    return n;
}

// Each column by the middle of what its items are connected to, from the left and from the right
// in turn; the order with the fewest crossings is kept.
function orderColumns(columns: Item[][]) {
    let best = columns.map(c => [...c]), fewest = crossings(columns);
    for (let round = 0; round < ORDER_ROUNDS && fewest > 0; round++) {
        const toRight = round % 2 === 0;
        for (const column of toRight ? columns : [...columns].reverse()) {
            const key = new Map(column.map(item => {
                const ends = toRight ? item.before : item.after;
                return [item, ends.length === 0 ? item.index
                    : ends.reduce((sum, e) => sum + place(e.item, e.y), 0) / ends.length];
            }));
            column.sort((a, b) => key.get(a)! - key.get(b)! || a.index - b.index);
            renumber(column);
        }
        const n = crossings(columns);
        if (n < fewest) {
            fewest = n;
            best = columns.map(c => [...c]);
        }
    }
    best.forEach((column, i) => {
        columns[i] = column;
        renumber(column);
    });
}

// ---- The heights -------------------------------------------------------------------------------

const gap = (a: Item, b: Item) => a.block !== undefined && b.block !== undefined ? ROW_GAP : LINE_GAP;

function setHeights(columns: Item[][]) {
    for (const column of columns)
        settle(column, column.map(() => 0));
    for (let round = 0; round < HEIGHT_ROUNDS; round++) {
        const toRight = round % 2 === 0;
        for (const column of toRight ? columns : [...columns].reverse())
            settle(column, column.map(item => {
                // Level with that side; at the end with both.
                const side = toRight ? item.before : item.after;
                const ends = round >= HEIGHT_ROUNDS - 2 || side.length === 0 ? [...item.before, ...item.after] : side;
                return ends.reduce((sum, e) => sum + e.item.y + e.y - e.own, 0) / ends.length;
            }));
    }
}

// Puts a column's items as near the heights they want as their order and the space between them
// allow: items that would meet move as one, to the middle of what they want.
function settle(column: Item[], wanted: number[]) {
    const groups: { sum: number, count: number }[] = [];
    const offsets: number[] = [];
    let offset = 0;
    column.forEach((item, i) => {
        if (i > 0)
            offset += column[i - 1].height + gap(column[i - 1], item);
        offsets.push(offset);
        let group = {sum: wanted[i] - offset, count: 1};
        for (let last = groups[groups.length - 1]; last !== undefined && last.sum / last.count > group.sum / group.count;
             last = groups[groups.length - 1]) {
            groups.pop();
            group = {sum: last.sum + group.sum, count: last.count + group.count};
        }
        groups.push(group);
    });
    let i = 0;
    for (const g of groups)
        for (let n = 0; n < g.count; n++, i++)
            column[i].y = g.sum / g.count + offsets[i];
}
