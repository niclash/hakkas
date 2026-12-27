// SPDX-License-Identifier: GPL-2.0-only
import {readFileSync} from "node:fs";
import {describe, expect, it} from "vitest";
import {arrangeBlocks, Block, Line} from "@/components/floweditor/arrange";

// 06 §4.4: "Arrange blocks".

const block = (id: string, height = 100, left = 0): Block => ({id, width: 200, height, left});
const line = (from: string, to: string, fromY = 50, toY = 50): Line => ({from, to, fromY, toY});
const place = (blocks: Block[], lines: Line[]) => Object.fromEntries(arrangeBlocks(blocks, lines));

// No two blocks meet, fixed values included.
function expectApart(blocks: Block[], at: Map<string, { x: number, y: number }>) {
    expect(at.size).toBe(blocks.length);
    for (const a of blocks)
        for (const b of blocks) {
            const p = at.get(a.id)!, q = at.get(b.id)!;
            if (a.id < b.id && p.x - a.left < q.x + b.width && q.x - b.left < p.x + a.width)
                expect(p.y + a.height <= q.y || q.y + b.height <= p.y, `${a.id} and ${b.id}`).toBe(true);
        }
}

describe("arranging blocks", () => {
    it("puts a chain in a level row, its sockets in line", () => {
        expect(place([block("c", 200), block("a"), block("b")], [line("a", "b"), line("b", "c", 50, 150)]))
            .toEqual({a: {x: 0, y: 100}, b: {x: 320, y: 100}, c: {x: 640, y: 0}});
    });

    it("leaves room for fixed values, and puts a source next to what it feeds", () => {
        const at = place([block("a"), block("b", 100, 150), block("c"), block("late")],
            [line("a", "b"), line("b", "c", 50, 20), line("late", "c", 50, 80)]);
        expect(at.b.x).toBe(200 + 120 + 150);
        expect(at.late.x).toBe(at.b.x);
        expect(at.late.y).toBeGreaterThan(at.b.y);
    });

    it("crosses no lines that need not cross", () => {
        const at = place(["x", "y", "p", "q", "end"].map(id => block(id)),
            [line("x", "q"), line("y", "p"), line("p", "end", 50, 20), line("q", "end", 50, 80)]);
        expect(at.p.y).toBeLessThan(at.q.y);
        expect(at.y.y).toBeLessThan(at.x.y);
    });

    it("cuts a loop where the signal comes back", () => {
        const at = place(["a", "b", "c"].map(id => block(id)), [line("a", "b"), line("b", "c"), line("c", "b", 50, 80), line("b", "b")]);
        expect([at.a.x, at.b.x, at.c.x]).toEqual([0, 320, 640]);
        expect(Object.keys(place([block("a"), block("b")], [line("a", "b"), line("b", "a")]))).toHaveLength(2);
    });

    it("puts unconnected parts below one another, and single blocks in rows", () => {
        const singles = Array.from({length: 6}, (_, i) => block("s" + i));
        const blocks = [...singles, block("a"), block("b"), block("c"), block("d")];
        const at = arrangeBlocks(blocks, [line("a", "b"), line("c", "d"), line("gone", "a")]);
        expectApart(blocks, at);
        expect(at.get("c")!.y).toBeGreaterThan(at.get("a")!.y);
        expect(at.get("s0")!.y).toBeGreaterThan(at.get("c")!.y);
        expect(at.get("s1")!.y).toBe(at.get("s0")!.y);
        expect(at.get("s5")!.y).toBeGreaterThan(at.get("s0")!.y);
        expect(arrangeBlocks([], []).size).toBe(0);
    });

    it("keeps blocks apart in any process, the same each time", () => {
        let seed = 7;
        const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
        for (let round = 0; round < 40; round++) {
            const blocks = Array.from({length: 2 + random(40)}, (_, i) => block("b" + i, 60 + random(300), random(2) * 160));
            const lines = Array.from({length: random(70)}, () =>
                line("b" + random(blocks.length), "b" + random(blocks.length), random(60), random(60)));
            const at = arrangeBlocks(blocks, lines);
            expectApart(blocks, at);
            expect(arrangeBlocks(blocks, lines)).toEqual(at);
        }
    });

    it("lays out the air handling unit in good time", () => {
        const {graph} = JSON.parse(readFileSync("../examples/ahu/Air Handling Unit.process.json", "utf8")).processes[0];
        const blocks = Object.keys(graph.blocks).map(id => block(id, 220, 160));
        const lines = graph.connections.map((c: any) => line(c.src.block ?? c.src.node, c.tgt.block ?? c.tgt.node));
        const start = performance.now();
        expectApart(blocks, arrangeBlocks(blocks, lines));
        expect(blocks.length).toBeGreaterThan(30);
        expect(performance.now() - start).toBeLessThan(1000);
    });
});
