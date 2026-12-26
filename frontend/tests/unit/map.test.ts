import {describe, expect, it} from "vitest";
import {isSensor} from "@/components/bindings";
import type {Binding, EnvDescription} from "@/components/protocols/environment";
import {addLink, addPort, addProcess, drawnBindings, emptyMap, envBoxes, layoutMap, layoutSides, linkKey, loadLinks, removeLink, removePort, removeProcess, renamePort, routedPath, routeLines, stepHolds} from "@/components/map/state";

// 06 §4.17: the process map's model, fed by link:links, link:add/remove and the port events.

const link = (a: string, o: string, b: string, i: string) => ({src: {graph: a, port: o}, tgt: {graph: b, port: i}});

describe("the process map's model", () => {
    it("loads link:links and follows links, idempotently", () => {
        const s = emptyMap();
        loadLinks(s, [link("p", "o", "q", "i")], [{graph: "p", inports: [], outports: ["o"]}, {graph: "q", inports: ["i"], outports: []}]);
        expect([...s.processes.keys()]).toEqual(["p", "q"]);
        addLink(s, link("p", "o", "q", "i"));
        expect(s.links).toHaveLength(1);
        addLink(s, link("q", "x", "p", "y"));
        removeLink(s, link("p", "o", "q", "i"));
        removeLink(s, link("p", "o", "q", "i"));
        expect(s.links).toEqual([link("q", "x", "p", "y")]);
        expect(linkKey(link("a.b", "c", "d", "e"))).not.toBe(linkKey(link("a", "b.c", "d", "e")));
    });

    it("follows processes and their ports", () => {
        const s = emptyMap();
        addProcess(s, "p");
        addPort(s, "p", "in", "a");
        addPort(s, "p", "in", "a");
        addPort(s, "p", "out", "b");
        addPort(s, "user/T", "in", "x");      // a component graph's: not on the map
        expect(s.processes.get("p")).toEqual({inports: ["a"], outports: ["b"]});
        expect(s.processes.has("user/T")).toBe(false);
        renamePort(s, "p", "in", "a", "c");
        renamePort(s, "p", "in", "a", "d");   // already renamed
        removePort(s, "p", "out", "b");
        removePort(s, "p", "out", "b");
        expect(s.processes.get("p")).toEqual({inports: ["c"], outports: []});
        addLink(s, link("p", "x", "q", "y"));
        removeProcess(s, "p");
        expect(s.processes.has("p")).toBe(false);
        expect(s.links).toEqual([]);
    });

    it("checks a step before undoing or redoing it", () => {
        const s = emptyMap();
        const l = link("p", "o", "q", "i");
        addLink(s, l);
        expect(stepHolds(s, [], {add: true, link: l}, true)).toBe(true);    // undo an add: the link is there
        expect(stepHolds(s, [], {add: false, link: l}, true)).toBe(false);  // someone made it again
        removeLink(s, l);
        expect(stepHolds(s, [], {add: true, link: l}, false)).toBe(true);   // redo the add: it is gone
        expect(stepHolds(s, [], {add: false, link: l}, true)).toBe(true);   // undo a remove: it is gone
    });

    it("lays the processes out in columns along the links", () => {
        const s = emptyMap();
        for (const g of ["a", "b", "c", "d", "e"])
            addProcess(s, g);
        addLink(s, link("a", "o", "b", "i"));
        addLink(s, link("b", "o", "c", "i"));
        addLink(s, link("a", "o", "c", "j"));
        addLink(s, link("d", "o", "d", "i"));     // to itself: no column of its own
        const at = layoutMap(s, g => ({width: g === "b" ? 400 : 300, height: 100}));
        expect(Object.fromEntries(at)).toEqual({
            a: {x: 0, y: 0}, d: {x: 0, y: 148}, e: {x: 0, y: 296},      // fed by no other process
            b: {x: 460, y: 0},                                          // columns 160 apart
            c: {x: 460 + 400 + 160, y: 0},                              // as wide as their widest
        });
        // A loop of links is cut somewhere, and every process placed.
        addLink(s, link("c", "o", "a", "k"));
        expect(layoutMap(s, () => ({width: 300, height: 100})).size).toBe(5);
    });

    const D: EnvDescription = {
        name: "sim",
        outPorts: [{id: "ai", type: "number", addressable: true, count: 2, names: ["", "Boiler"]}, {id: "io2-fault", type: "bool"}, {id: "loose", type: "number"}],
        inPorts: [{id: "dq", type: "bool", addressable: true, count: 2}],
        modules: [{slot: 0, builtin: true, type: "c/IO", ports: []}, {slot: 1, name: "AI", type: "ai", ports: ["ai"]},
            {slot: 2, type: "ssr", ports: ["io2-fault", "dq"]}],
    };
    const shown = (all: boolean, ...bindings: Binding[]) => envBoxes(D, bindings, all)
        .map(b => [b.key, b.title, b.channels.map(c => c.label).join()]);

    it("makes a box of each module's bound channels, or of all", () => {
        expect(shown(false)).toEqual([]);
        expect(shown(false, {graph: "p", port: "i", env: "ai", index: 2}, {graph: "p", port: "o", env: "dq", index: 1}))
            .toEqual([["sensors:1", "IO1: AI", "ai[2]"], ["actuators:2", "IO2: ssr", "dq[1]"]]);
        expect(shown(true)).toEqual([["sensors:1", "IO1: AI", "ai[1],ai[2]"], ["sensors:2", "IO2: ssr", "io2-fault"],
            ["actuators:2", "IO2: ssr", "dq[1],dq[2]"], ["sensors:3", "Other ports", "loose"]]);
        expect(envBoxes({...D, modules: []}, [], true).map(b => b.title)).toEqual(["sim", "sim"]);
    });

    it("draws the bindings whose process has the port, on the binding's side", () => {
        const s = emptyMap();
        loadLinks(s, [], [{graph: "p", inports: ["a"], outports: ["b"]}]);
        const b = (graph: string, port: string, env: string): Binding => ({graph, port, env, index: 1});
        const drawn = drawnBindings(s, [b("p", "a", "ai"), b("p", "b", "dq"), b("p", "b", "ai"), b("p", "gone", "ai"),
            b("q", "a", "ai"), b("p", "a", "unknown")], env => isSensor(D, env));
        expect(drawn).toEqual([b("p", "a", "ai"), b("p", "b", "dq")]);
    });

    it("checks a binding's step like a link's", () => {
        const s = emptyMap(), binding = {graph: "p", port: "a", env: "loose"};
        expect(stepHolds(s, [{...binding, index: 0}], {add: true, binding}, true)).toBe(true);
        expect(stepHolds(s, [{...binding, port: "b"}], {add: true, binding}, true)).toBe(false);
        expect(stepHolds(s, [], {add: false, binding}, true)).toBe(true);
    });

    it("puts the sensors left of the processes and the actuators right", () => {
        const box = (key: string, sensor: boolean, width: number) => ({key, sensor, width, height: 100});
        const at = layoutSides([{x: 0, width: 300}, {x: 460, width: 200}],
            [box("s1", true, 200), box("a1", false, 250), box("s2", true, 240)]);
        expect(Object.fromEntries(at)).toEqual({s1: {x: -400, y: 0}, s2: {x: -400, y: 148}, a1: {x: 820, y: 0}});
        expect(layoutSides([], [box("s", true, 200)]).get("s")).toEqual({x: -360, y: 0});
    });

    it("takes a line past the boxes between its ends", () => {
        const box = (x: number, y: number) => ({x, y, width: 100, height: 100});
        const boxes = [box(0, 0), box(200, 0), box(200, 148), box(400, 0)];
        const line = (id: string, from: number, to: number, y1: number, y2: number) => ({id, from, to, y1, y2});
        const at = routeLines(boxes, [line("near", 0, 1, 50, 50), line("top", 0, 3, 20, 20), line("mid", 0, 3, 90, 90),
            line("mid2", 0, 3, 90, 90), line("low", 0, 3, 240, 240), line("clear", 0, 3, 290, 290),
            line("far", 0, 3, 90, 900), line("back", 3, 0, 50, 50)]);
        expect(Object.fromEntries(at)).toEqual({
            top: [{x1: 200, x2: 300, y: -28}], low: [{x1: 200, x2: 300, y: 276}],
            mid: [{x1: 200, x2: 300, y: 124}], mid2: [{x1: 200, x2: 300, y: 136}],     // side by side
        });      // "clear" and "far" run free of the boxes: as they are
        const p = routedPath({x: 100, y: 20}, {x: 400, y: 20}, at.get("top")!);
        expect(p.path).toBe("M 100 20 C 150 20 150 -28 200 -28 L 300 -28 C 350 -28 350 20 400 20");
        expect(p.last).toBe("M 300 -28 C 350 -28 350 20 400 20");
    });

    it("passes only the boxes a line would run into", () => {
        const box = (x: number, y: number) => ({x, y, width: 100, height: 100});
        // In the way of the first, clear of the second, which is far above.
        const boxes = [box(0, 0), box(200, 0), box(400, -900), box(600, 0)];
        expect(routeLines(boxes, [{id: "a", from: 0, to: 3, y1: 80, y2: 80}]).get("a")).toEqual([{x1: 200, x2: 300, y: 128}]);
    });
});
