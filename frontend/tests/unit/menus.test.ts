// SPDX-License-Identifier: GPL-2.0-only
import {describe, expect, it} from "vitest";
import {menuFor, nextIndex, searchTypes} from "@/components/floweditor/menus";

// 06 §4.4: what each context menu offers, the block search, and moving through a menu.

const actions = (target: Parameters<typeof menuFor>[0]) => menuFor(target).map(i => i.action);

describe("menuFor", () => {
    it("the canvas", () => {
        expect(actions({kind: "canvas"})).toEqual(["add-block", "select-all", "zoom-fit", "arrange", "watch-all"]);
        expect(actions({kind: "canvas", canPaste: true})).toEqual(["add-block", "paste", "select-all", "zoom-fit", "arrange", "watch-all"]);
        expect(actions({kind: "canvas", watchingAll: true})).toContain("unwatch-all");
        // With blocks selected: a composite type from them (06 §4.9).
        expect(actions({kind: "canvas", selected: 2}))
            .toEqual(["add-block", "select-all", "zoom-fit", "arrange", "create-composite", "watch-all"]);
        expect(menuFor({kind: "canvas", selected: 3})[4].label).toBe("Create composite type from 3 blocks…");
        expect(menuFor({kind: "canvas", selected: 1})[4].label).toBe("Create composite type…");
    });

    it("a block, alone or in a selection", () => {
        expect(actions({kind: "block", id: "a", selected: 0})).toEqual(
            ["rename", "edit-inputs", "watch-inputs", "cut", "copy", "duplicate", "create-composite", "delete-block"]);
        expect(actions({kind: "block", id: "a", selected: 1, watched: true})).toEqual(
            ["rename", "edit-inputs", "unwatch-inputs", "cut", "copy", "duplicate", "create-composite", "delete-block"]);
        const many = menuFor({kind: "block", id: "a", selected: 3});
        expect(many.map(i => i.action)).toEqual(
            ["rename", "edit-inputs", "watch-inputs", "cut", "copy", "duplicate", "create-composite", "delete-selection"]);
        expect(many[3].label).toBe("Cut 3 blocks");
        expect(many[3].shortcut).toBe("Ctrl+X");
        expect(many[4].label).toBe("Copy 3 blocks");
        expect(many[6].label).toBe("Create composite type from 3 blocks…");
        expect(many[7].label).toBe("Delete 3 blocks");
    });

    it("an input, by what feeds it", () => {
        expect(actions({kind: "input", id: "a", port: "in", source: {kind: "default"}})).toEqual(["set-value", "watch", "expose-input"]);
        expect(actions({kind: "input", id: "a", port: "in", source: {kind: "fixed", value: "1"}, watched: true}))
            .toEqual(["change-value", "clear-value", "unwatch", "expose-input"]);
        expect(actions({kind: "input", id: "a", port: "in", source: {kind: "connected", from: "b.out"}}))
            .toEqual(["disconnect", "watch", "expose-input"]);
    });

    it("a value node and a connection", () => {
        expect(actions({kind: "value", id: "a", port: "in"})).toEqual(["change-value", "clear-value", "watch"]);
        expect(actions({kind: "connection"})).toEqual(["delete-connection", "watch"]);
        expect(actions({kind: "connection", watched: true})).toEqual(["delete-connection", "unwatch"]);
        expect(actions({kind: "output", id: "a", port: "out"})).toEqual(["expose-output"]);
        expect(actions({kind: "port", direction: "in", name: "x"})).toEqual(["rename-port", "remove-port"]);
    });

    // 06 §4.14: binding (a process port, plan task 70) to the environment, when there is one.
    it("binding: a free input, an output or a process port binds; a bound one unbinds", () => {
        expect(actions({kind: "input", id: "a", port: "in", source: {kind: "default"}, environment: true}))
            .toEqual(["set-value", "bind", "watch", "expose-input"]);
        expect(actions({kind: "input", id: "a", port: "in", source: {kind: "fixed", value: "1"}, environment: true}))
            .not.toContain("bind");
        const bound = menuFor({kind: "input", id: "a", port: "in", source: {kind: "bound", channel: "ain[2]", port: "level"},
            environment: true});
        expect(bound.map(i => i.action)).toEqual(["unbind", "watch", "expose-input"]);
        expect(bound[0]).toMatchObject({label: "Unbind from ain[2]", arg: "ain[2]"});
        expect(actions({kind: "output", id: "a", port: "out", environment: true})).toEqual(["bind", "expose-output"]);
        // An output may drive several actuators: one unbind each, and binding stays offered.
        const out = menuFor({kind: "output", id: "a", port: "out", environment: true, bindings: ["relay[1]", "lamp"]});
        expect(out.map(i => [i.action, i.arg])).toEqual([["bind", undefined], ["unbind", "relay[1]"], ["unbind", "lamp"],
            ["expose-output", undefined]]);
        // A process port: a bound inport has its one source.
        expect(actions({kind: "port", direction: "in", name: "x", environment: true}))
            .toEqual(["bind", "rename-port", "remove-port"]);
        expect(actions({kind: "port", direction: "in", name: "x", environment: true, bindings: ["ain[1]"]}))
            .toEqual(["unbind", "rename-port", "remove-port"]);
        expect(actions({kind: "port", direction: "out", name: "y", environment: true, bindings: ["relay[1]"]}))
            .toEqual(["bind", "unbind", "rename-port", "remove-port"]);
    });

    // 06 §4.18: linking a process port to another process's; one source per input.
    it("linking: a free input, an output or a process port; a linked one unlinks", () => {
        const links = [{key: "k", text: "Pump.level"}];
        expect(actions({kind: "input", id: "a", port: "in", source: {kind: "default"}, environment: true, process: true}))
            .toEqual(["set-value", "bind", "link", "watch", "expose-input"]);
        const l = {src: {graph: "p", port: "level"}, tgt: {graph: "q", port: "x"}};
        const input = menuFor({kind: "input", id: "a", port: "in", source: {kind: "linked", link: l, port: "x"}, process: true, links});
        expect(input.map(i => i.action)).toEqual(["unlink", "watch", "expose-input"]);
        expect(input[0]).toMatchObject({label: "Unlink from Pump.level", arg: "k"});
        expect(actions({kind: "output", id: "a", port: "out", process: true, links})).toEqual(["link", "unlink", "expose-output"]);
        expect(actions({kind: "port", direction: "in", name: "x", environment: true, process: true}))
            .toEqual(["bind", "link", "rename-port", "remove-port"]);
        expect(actions({kind: "port", direction: "in", name: "x", environment: true, process: true, links}))
            .toEqual(["unlink", "rename-port", "remove-port"]);
        expect(actions({kind: "port", direction: "in", name: "x", environment: true, process: true, bindings: ["ain[1]"]}))
            .toEqual(["unbind", "rename-port", "remove-port"]);
        expect(actions({kind: "port", direction: "out", name: "y", process: true, links}))
            .toEqual(["link", "unlink", "rename-port", "remove-port"]);
    });
});

describe("searchTypes", () => {
    const names = ["math/Add2", "math/Add4", "compare/Greater", "process/Deadband", "timing/DayOfWeek"];

    it("everything for no text; names starting with it first, then names containing it", () => {
        expect(searchTypes(names, " ")).toEqual(names);
        expect(searchTypes(names, "add")).toEqual(["math/Add2", "math/Add4"]);
        expect(searchTypes(["x/Greater", "y/Eat"], "eat")).toEqual(["y/Eat", "x/Greater"]);
        expect(searchTypes(names, "DAY")).toEqual(["timing/DayOfWeek"]);
        expect(searchTypes(names, "math")).toEqual(["math/Add2", "math/Add4"]);
        expect(searchTypes(names, "zzz")).toEqual([]);
    });
});

describe("nextIndex", () => {
    it("moves and wraps", () => {
        expect(nextIndex(0, 3, "ArrowDown")).toBe(1);
        expect(nextIndex(2, 3, "ArrowDown")).toBe(0);
        expect(nextIndex(0, 3, "ArrowUp")).toBe(2);
        expect(nextIndex(-1, 3, "ArrowUp")).toBe(2);
        expect(nextIndex(1, 3, "Home")).toBe(0);
        expect(nextIndex(1, 3, "End")).toBe(2);
        expect(nextIndex(0, 0, "ArrowDown")).toBe(-1);
    });
});
