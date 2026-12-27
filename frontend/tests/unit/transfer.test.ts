// SPDX-License-Identifier: GPL-2.0-only
import {describe, expect, it} from "vitest";
import {
    channelNamesOf, DeviceState, fileName, GraphFile, graphFromSnapshot, insideCommands, linksToMake, namesPlan, parseTransferFile, parseUpload, portsOf,
    sameInside, sameSource, sourceType, transferFile, transferText, TypeFile, typeOrder, typesUsed, uploadPlan
} from "@/components/transfer";

// 06 §4.16: the process file, a graph from its snapshot, the commands that make it again, and what
// an upload would do.

const snapshot = [
    {command: "clear", payload: {id: "p1", name: "Pump", main: true, description: "d", icon: "cog"}},
    {command: "addnode", payload: {graph: "p1", id: "a", component: "math/Add2", metadata: {x: 10, y: 20, color: "red"}}},
    {command: "addnode", payload: {graph: "p1", id: "b", component: "user/Twice", metadata: {x: 300, y: 20}}},
    {command: "addinport", payload: {graph: "p1", name: "level", node: "a", port: "in1"}},
    {command: "addoutport", payload: {graph: "p1", name: "out", node: "b", port: "out"}},
    {command: "addinitial", payload: {graph: "p1", src: {data: "5"}, tgt: {node: "a", port: "in2"}}},
    {command: "addedge", payload: {graph: "p1", src: {node: "a", port: "out"}, tgt: {node: "b", port: "in"}, metadata: {route: 3}}},
    {command: "addnode", payload: {graph: "other", id: "x", component: "math/Add2", metadata: {x: 0, y: 0}}},
];

const pump = graphFromSnapshot(snapshot) as GraphFile;

const twice: TypeFile = {
    id: "user/Twice", name: "Twice", library: "user", description: "", icon: "", started: false,
    blocks: {m: {component: "math/Multiply2", metadata: {x: 0, y: 0}}},
    connections: [{src: {data: "2"}, tgt: {block: "m", port: "in2"}}],
    inports: [{name: "in", block: "m", port: "in1"}], outports: [{name: "out", block: "m", port: "out"}],
};

describe("graphFromSnapshot", () => {
    it("is the graph file of the snapshot: blocks with their metadata, ports, initials, connections", () => {
        expect(pump).toEqual({
            id: "p1", name: "Pump", description: "d", icon: "cog", started: false,
            blocks: {a: {component: "math/Add2", metadata: {x: 10, y: 20, color: "red"}},
                b: {component: "user/Twice", metadata: {x: 300, y: 20}}},
            connections: [{src: {data: "5"}, tgt: {block: "a", port: "in2"}},
                {src: {block: "a", port: "out"}, tgt: {block: "b", port: "in"}, metadata: {route: 3}}],
            inports: [{name: "level", block: "a", port: "in1"}], outports: [{name: "out", block: "b", port: "out"}],
        });
        expect(graphFromSnapshot([])).toBeUndefined();
    });

    it("a component graph keeps its library", () => {
        const t = graphFromSnapshot([{command: "clear", payload: {id: "user/X", name: "X", main: false, library: "user"}}]);
        expect(t).toMatchObject({id: "user/X", library: "user"});
    });
});

describe("insideCommands", () => {
    it("makes the graph again, in the snapshot's order", () => {
        expect(insideCommands(pump, "p1").map(c => [c.command, c.payload])).toEqual([
            ["addnode", {graph: "p1", id: "a", component: "math/Add2", metadata: {x: 10, y: 20, color: "red"}}],
            ["addnode", {graph: "p1", id: "b", component: "user/Twice", metadata: {x: 300, y: 20}}],
            ["addinport", {graph: "p1", public: "level", node: "a", port: "in1"}],
            ["addoutport", {graph: "p1", public: "out", node: "b", port: "out"}],
            ["addinitial", {graph: "p1", src: {data: "5"}, tgt: {node: "a", port: "in2"}}],
            ["addedge", {graph: "p1", src: {node: "a", port: "out"}, tgt: {node: "b", port: "in"}, metadata: {route: 3}}],
        ]);
    });
});

describe("the file", () => {
    const file = transferFile([{graph: pump, bindings: {environment: "plant", bindings: [{port: "level", env: "ai", index: 2}]}}],
        [twice], {label: "Hakkas", id: "e1", version: "1"}, new Date("2026-10-26T10:00:00Z"));

    it("reads back what is written", () => {
        expect(file.saved).toBe("2026-10-26T10:00:00.000Z");
        expect(parseTransferFile(transferText(file))).toEqual(file);
    });

    it("takes a plain graph file, as the engine saves one, as one process", () => {
        const f = parseTransferFile(JSON.stringify({id: "g", name: "G", started: true,
            blocks: {a: {component: "math/Add2", metadata: {x: 1, y: 2}}},
            connections: [{src: {data: 4}, tgt: {process: "a", port: "in1"}}], inports: [], outports: []}));
        expect(typeof f).toBe("object");
        if (typeof f === "object") {
            expect(f.processes).toHaveLength(1);
            expect(f.processes[0].graph).toMatchObject({id: "g", started: true,
                connections: [{src: {data: 4}, tgt: {block: "a", port: "in1"}}]});
            expect(f.processes[0].bindings).toBeUndefined();
        }
    });

    it("says what is wrong", () => {
        expect(parseTransferFile("{")).toBe("Not a process file: not JSON");
        expect(parseTransferFile("[]")).toBe("Not a process file: expected an object");
        expect(parseTransferFile(`{"format":"x"}`)).toBe("Not a process file: format: expected hakkas/processes");
        expect(parseTransferFile(`{"format":"hakkas/processes","version":2}`)).toBe("version: expected 1");
        expect(parseTransferFile(`{"format":"hakkas/processes","version":1,"processes":[{"graph":{"id":""}}]}`))
            .toBe("processes[0].graph: id: expected a graph id");
        expect(parseTransferFile(`{"format":"hakkas/processes","version":1,"processes":[{"graph":{"id":"g",` +
            `"connections":[{"src":{"block":"a"},"tgt":{"block":"b","port":"x"}}]}}]}`))
            .toBe("processes[0].graph: connections[0]: expected {src, tgt}");
        expect(parseTransferFile(`{"format":"hakkas/processes","version":1,"processes":[{"graph":{"id":"g"},` +
            `"bindings":{"environment":"","bindings":[]}}]}`))
            .toBe("processes[0].bindings: environment: expected a non-empty string");
    });

    it("names files safely", () => {
        expect(fileName("Pump / tank 2", ".process.json")).toBe("Pump _ tank 2.process.json");
        expect(fileName("***", ".backup.json")).toBe("_.backup.json");
        expect(fileName("", ".x")).toBe("hakkas.x");
    });
});

describe("types", () => {
    const outer: TypeFile = {...twice, id: "user/Four", name: "Four",
        blocks: {t1: {component: "user/Twice", metadata: {x: 0, y: 0}}, t2: {component: "user/Twice", metadata: {x: 0, y: 0}}}};

    it("used by graphs, and the types those use", () => {
        const types = new Map([[twice.id, twice], [outer.id, outer]]);
        expect(typesUsed([pump], types)).toEqual(["user/Twice"]);
        const four: GraphFile = {...pump, blocks: {f: {component: "user/Four", metadata: {x: 0, y: 0}}}};
        expect(typesUsed([four], types).sort()).toEqual(["user/Four", "user/Twice"]);
    });

    it("are made after the types they use", () => {
        expect(typeOrder([outer, twice]).map(t => t.id)).toEqual(["user/Twice", "user/Four"]);
        const loop: TypeFile = {...twice, id: "user/Loop", blocks: {l: {component: "user/Loop", metadata: {x: 0, y: 0}}}};
        expect(typeOrder([loop]).map(t => t.id)).toEqual(["user/Loop"]);
    });

    it("are the same without regard to positions; an initial as text", () => {
        const moved: TypeFile = {...twice, blocks: {m: {component: "math/Multiply2", metadata: {x: 99, y: 99}}},
            connections: [{src: {data: 2}, tgt: {block: "m", port: "in2"}}]};
        expect(sameInside(twice, moved)).toBe(true);
        expect(sameInside(twice, {...twice, connections: []})).toBe(false);
        expect(sameInside(twice, {...twice, inports: [{name: "x", block: "m", port: "in1"}]})).toBe(false);
    });
});

describe("uploadPlan", () => {
    const device = (over: Partial<DeviceState> = {}): DeviceState => ({
        processes: new Map([["p1", {name: "Old pump", running: true}]]),
        types: new Map<string, TypeFile | null>([["math/Add2", null], ["math/Multiply2", null]]),
        environment: "plant", ...over,
    });

    it("replaces a process of the same id, adds a missing type, notes what the engine lacks", () => {
        const odd: GraphFile = {...pump, id: "p2", name: "Odd", blocks: {z: {component: "x/Zap", metadata: {x: 0, y: 0}}}};
        const file = transferFile([{graph: pump, bindings: {environment: "plant", bindings: [{port: "level", env: "ai"}]}},
            {graph: odd}], [twice], undefined);
        const plan = uploadPlan(file, device());
        expect(plan.types.map(t => [t.type.id, t.action])).toEqual([["user/Twice", "add"]]);
        expect(plan.processes.map(p => [p.entry.graph.id, p.replaces, p.missing, p.bindings, p.include])).toEqual([
            ["p1", {name: "Old pump", running: true}, [], "apply", true],
            ["p2", undefined, ["x/Zap"], "none", true],
        ]);
    });

    it("keeps the engine's type, the same or not, and a built-in one; bindings without an environment", () => {
        const file = transferFile([{graph: pump, bindings: {environment: "plant", bindings: [{port: "level", env: "ai"}]}}],
            [twice, {...twice, id: "math/Add2"}, {...twice, id: "user/Other"}], undefined);
        const plan = uploadPlan(file, device({
            environment: undefined,
            types: new Map<string, TypeFile | null>([["math/Add2", null], ["user/Twice", {...twice}],
                ["user/Other", {...twice, id: "user/Other", connections: []}]]),
        }));
        expect(plan.types.map(t => [t.type.id, t.action])).toEqual([
            ["user/Twice", "same"], ["math/Add2", "builtin"], ["user/Other", "different"]]);
        expect(plan.processes[0].bindings).toBe("no-environment");
    });
});

describe("links between processes (06 §4.16, plan task 79)", () => {
    const l = (a: string, o: string, b: string, i: string) => ({src: {graph: a, port: o}, tgt: {graph: b, port: i}});

    it("travel in a backup's file, and a malformed one is refused", () => {
        const file = {...transferFile([{graph: pump}], [], undefined), links: [l("p1", "o", "p1", "level")]};
        expect(parseTransferFile(transferText(file))).toEqual(file);
        expect(parseTransferFile(JSON.stringify({...file, links: [{src: {graph: "p1"}}]})))
            .toBe('links[0]: expected {"src":{"graph","port"},"tgt":{"graph","port"}}');
        expect(parseTransferFile(JSON.stringify({...file, links: {}}))).toBe("links: expected an array");
        // Several files uploaded together: their links together.
        const set = parseUpload([{name: "a.json", text: transferText(file)}, {name: "b.json", text: transferText(file)}]);
        expect(typeof set !== "string" && set.file.links).toEqual([l("p1", "o", "p1", "level"), l("p1", "o", "p1", "level")]);
    });

    it("are made after the upload: the file's, and a replaced process's from the device", () => {
        const file = {...transferFile([{graph: pump}, {graph: {...pump, id: "p2", name: "New"}}], [], undefined),
            links: [l("p1", "o", "p2", "i")]};
        const plan = uploadPlan(file, {processes: new Map([["p1", {name: "Old pump", running: false}]]),
            types: new Map<string, TypeFile | null>([["math/Add2", null]]),
            links: [l("p1", "o", "p2", "i"), l("x", "o", "p1", "level"), l("x", "o", "y", "i")]});
        // The file's first; the device's to and from p1 (replaced), each once; x to y not touched.
        expect(linksToMake(plan)).toEqual([l("p1", "o", "p2", "i"), l("x", "o", "p1", "level")]);
        plan.processes[0].include = false;    // p1 left out: not replaced
        expect(linksToMake(plan)).toEqual([l("p1", "o", "p2", "i")]);
    });
});

describe("channel names (06 §4.16, plan task 69)", () => {
    const env = (name: string, ai?: string[], temp?: string[]) => ({name, modules: [], inPorts: [], outPorts: [
        {id: "ai", type: "number" as const, addressable: true, count: 3, names: ai}, {id: "temp", type: "number" as const, names: temp}]});
    const names = {environment: "lab", names: [{env: "ai", index: 2, name: "Boiler"}, {env: "temp", name: "Room"}]};

    it("travel in a backup's file, and malformed ones are refused", () => {
        expect(channelNamesOf(env("lab", ["", "Boiler"], ["Room"]))).toEqual(names);
        expect(channelNamesOf(env("lab"))).toBeUndefined();
        const file = {...transferFile([], [], undefined), channelNames: names};
        expect(parseTransferFile(transferText(file))).toEqual(file);
        expect(parseTransferFile(JSON.stringify({...file, channelNames: []}))).toBe('channelNames: expected {"environment","names"}');
        for (const bad of [{env: "ai"}, {env: "ai", index: 0, name: "x"}, {env: "ai", index: 1, name: ""}])
            expect(parseTransferFile(JSON.stringify({...file, channelNames: {environment: "lab", names: [bad]}})))
                .toBe('channelNames.names[0]: expected {"env","index"?,"name"}');
        const set = parseUpload([{name: "a.json", text: transferText(file)},
            {name: "b.json", text: transferText(transferFile([{graph: pump}], [], undefined))}]);
        expect(typeof set !== "string" && set.file.channelNames).toEqual(names);
    });

    it("are given where they differ and the channel exists; at first only in the same environment", () => {
        expect(namesPlan(names, env("lab", ["Other", "Old"])))
            .toEqual({environment: "lab", names: names.names, replaced: 1, missing: [], include: true});
        expect(namesPlan(names, env("lab", ["", "Boiler"]))).toMatchObject({names: [names.names[1]], replaced: 0, include: true});
        expect(namesPlan(names, env("lab", ["", "Boiler"], ["Room"]))).toMatchObject({names: [], missing: [], include: false});
        expect(namesPlan(names, env("field"))).toMatchObject({names: names.names, include: false});
        expect(namesPlan({environment: "lab", names: [{env: "ai", index: 9, name: "x"}]}, env("lab")))
            .toMatchObject({names: [], missing: ["ai[9]"], include: false});
        expect(namesPlan(names, undefined)).toBeUndefined();
        expect(namesPlan(undefined, env("lab"))).toBeUndefined();
    });
});

describe("type files (03 §5.1)", () => {
    const day = {name: "schedule/DaySchedule", icon: "schedule", description: "Day",
        blocks: [{name: "Time", type: "timing/MinuteRange"}], connections: [], initials: [{src: 5, tgt: "Time.x"}],
        inports: [{name: "range", tgt: "Time.range", description: "Time of day"}], outports: [{name: "out", src: "Time.out"}]};
    const week = {name: "schedule/WeekSchedule", blocks: [{name: "D", type: "schedule/DaySchedule"},
        {name: "E", type: "schedule/DaySchedule"}]};
    const text = (v: unknown) => JSON.stringify(v, null, 2);

    it("are told from process files; several files are one upload", () => {
        const twoFiles = parseUpload([
            {name: "a.process.json", text: transferText(transferFile([{graph: pump}], [twice], undefined))},
            {name: "Week.json", text: text(week)},
            {name: "b.json", text: JSON.stringify({...pump, name: "Newer"})},
            {name: "Day.json", text: text(day)},
        ]);
        if (typeof twoFiles === "string")
            throw new Error(twoFiles);
        expect(twoFiles.file.processes.map(p => p.graph.name)).toEqual(["Newer"]);
        expect(twoFiles.file.types.map(t => t.id)).toEqual(["user/Twice"]);
        expect(twoFiles.sources.map(t => [t.name, t.uses])).toEqual([
            ["schedule/WeekSchedule", ["schedule/DaySchedule"]], ["schedule/DaySchedule", ["timing/MinuteRange"]]]);
        expect(twoFiles.sources[1].code).toBe(JSON.stringify(day));
        expect(parseUpload([{name: "x.json", text: "{"}])).toBe("x.json: not JSON");
        expect(parseUpload([{name: "y.json", text: "[1]"}])).toBe("y.json: Not a process file: expected an object");
    });

    it("compare as the engine's canonical form keeps them", () => {
        const s = sourceType(day);
        const canonical = {...day, initials: [{src: 5, tgt: "Time.x"}]};
        expect(sameSource(s, JSON.stringify(canonical))).toBe(true);
        expect(sameSource(sourceType({...day, initials: [{src: "5", tgt: "Time.x"}]}), JSON.stringify(canonical))).toBe(true);
        expect(sameSource(s, JSON.stringify({...canonical, inports: [{name: "range", tgt: "Time.range"}]}))).toBe(false);
        expect(sameSource(s, "not json")).toBe(false);
    });

    it("are planned first, each after the ones it uses", () => {
        const file = transferFile([{graph: {...pump, blocks: {w: {component: "schedule/WeekSchedule", metadata: {}}}}}], [], undefined);
        const plan = uploadPlan(file, {
            processes: new Map(), environment: undefined,
            types: new Map<string, TypeFile | null>([["schedule/DaySchedule", twice], ["math/Add2", null]]),
            sources: new Map([["schedule/DaySchedule", JSON.stringify(day)]]),
        }, [sourceType(week), sourceType(day), sourceType({...day, name: "math/Add2"}), sourceType({...day, name: "x/Odd"})]);
        expect(plan.sources.map(p => [p.source.name, p.action])).toEqual([
            ["schedule/DaySchedule", "same"], ["schedule/WeekSchedule", "add"], ["math/Add2", "builtin"], ["x/Odd", "add"]]);
        expect(plan.processes[0].missing).toEqual([]);
        const other = uploadPlan(file, {processes: new Map(), types: new Map([["schedule/DaySchedule", twice]]),
            sources: new Map([["schedule/DaySchedule", JSON.stringify({...day, description: "Other"})]])}, [sourceType(day)]);
        expect(other.sources[0].action).toBe("different");
    });
});

describe("portsOf", () => {
    it("is the process ports with their block ports, and the inputs with a source", () => {
        expect(portsOf(pump)).toEqual({inports: {level: "a.in1"}, outports: {out: "b.out"}, sourced: new Set(["a.in2", "b.in"])});
    });
});
