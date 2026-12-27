// SPDX-License-Identifier: GPL-2.0-only
import type {Page} from "@playwright/test";
import {readFileSync} from "node:fs";
import {expect, test, VIEWER} from "./fixtures";
import {block, blocks, loggedIn, openProcess, processItem} from "./ui";

// 06 §4.14: the environment (02 §3.7) — its panel, binding process ports (plan task 70) from
// their markers' menus and from a block port's (exposing it first), the markers showing their
// bindings, undo, and a bindings file loaded (with the mapping dialog) or saved.

const G = "0826152e-3014-4c89-9380-ec4991a76af2";

const SIM = {
    name: "sim",
    description: "Test environment",
    outPorts: [{id: "io1-ai", type: "number", addressable: true, count: 2, unit: "V"}, {id: "temp", type: "number"}],
    inPorts: [{id: "io2-dq", type: "bool", addressable: true, count: 2}],
    modules: [{slot: 0, builtin: true, type: "c/IO", ports: []}, {slot: 1, type: "c_aiv", name: "C AIV", serial: "7", ports: ["io1-ai"]},
        {slot: 2, type: "c/SSR", ports: ["io2-dq"]}],
    carrier: {type: "c_8", name: "C 8", vendor: "Maker", slots: 7, builtin: [{slot: 0}],
        comm: [{slot: 1, type: "c_ethernet", name: "C Ethernet", ip: {mode: "dhcp", address: "10.0.0.5", prefix: 24}}],
        mcu: {type: "c_mcu6", name: "C MCU6", serial: "M6"}},
};

test.use({environment: SIM});

async function openExample(page: Page, url: string) {
    await loggedIn(page, url);
    await openProcess(page, "Simple Example");
    await expect(blocks(page)).toHaveCount(8);
}

const item = (page: Page, action: string, arg?: string) => page.getByTestId("context-menu")
    .locator(`[data-action="${action}"]` + (arg !== undefined ? `[data-arg="${arg}"]` : ""));
const row = (page: Page, id: string, side: "input" | "output", port: string) =>
    block(page, id).getByTestId(side + "-" + port).getByTestId(side + "-title");
const marker = (page: Page, direction: "in" | "out", name: string) =>
    page.locator(`[data-testid=port-node][data-direction="${direction}"][data-name="${name}"]`);
const channel = (page: Page, label: string) => page.locator(`[data-testid=env-channel][data-channel="${label}"]`);

// Binds a block port from its menu: through the process port exposing it, or a new one named
// `name` (06 §4.14).
async function bind(page: Page, id: string, side: "input" | "output", port: string, label: string, name?: string) {
    await row(page, id, side, port).click({button: "right"});
    await item(page, "bind").click();
    if (name !== undefined)
        await page.getByTestId("bind-port-name").fill(name);
    await page.getByTestId("bind-channel").selectOption(label);
    await page.getByTestId("dialog-ok").click();
    await expect(page.getByTestId("bind-channel")).toHaveCount(0);
}

test("the panel shows the environment; a port is bound and unbound from its menus, and undone", async ({page, engine}) => {
    await openExample(page, engine.url);
    await expect(page.getByTestId("env-name")).toHaveText("sim");
    // A name is shown, else the type; with a name the type is the tooltip (plan task 68).
    await expect(page.getByTestId("env-carrier")).toContainText("C 8 · Maker · 8 I/O slots");
    await expect(page.getByTestId("env-carrier")).toHaveAttribute("title", "c_8");
    await expect(page.getByTestId("env-comm")).toHaveText("Comm 1: C Ethernet · dhcp 10.0.0.5/24");
    await expect(page.getByTestId("env-mcu")).toHaveText("MCU: C MCU6 · serial M6");      // plan task 73
    await expect(page.getByTestId("env-mcu")).toHaveAttribute("title", "c_mcu6");
    await expect(page.getByTestId("env-module")).toHaveCount(4);   // 3 modules, the ports no module lists
    const summaries = page.getByTestId("env-module").locator("summary");
    await expect(summaries.nth(1)).toHaveText("IO1: C AIV");
    await expect(summaries.nth(1)).toHaveAttribute("title", "c_aiv · serial 7");
    await expect(summaries.nth(2)).toHaveText("IO2: c/SSR");
    const other = await engine.client();
    await other.connectGraph(G);

    // A block's input that no process port exposes: exposed as one (its name offered), which is
    // bound to a sensor.
    await row(page, "block1", "input", "in1").click({button: "right"});
    await item(page, "bind").click();
    await expect(page.getByTestId("bind-port-name")).toHaveValue("in1");
    await page.getByTestId("bind-port-name").fill("level");
    await page.getByTestId("bind-channel").selectOption("io1-ai[2]");
    await expect(page.getByTestId("bind-warning")).toHaveCount(0);
    await page.getByTestId("dialog-ok").click();
    await expect(page.getByTestId("bind-channel")).toHaveCount(0);
    expect((await other.next(m => m.command === "addinport")).payload).toMatchObject({graph: G, name: "level", node: "block1", port: "in1"});
    expect((await other.next(m => m.command === "bind")).payload).toEqual({graph: G, port: "level", env: "io1-ai", index: 2});
    await expect(marker(page, "in", "level")).toHaveAttribute("data-bound", "io1-ai[2]");
    await expect(marker(page, "in", "level").getByTestId("port-binding")).toHaveText("⇄ io1-ai[2]");
    await expect(page.locator("[data-testid=port-connection][data-bound=true]")).toHaveCount(1);
    await expect(channel(page, "io1-ai[2]")).toHaveAttribute("data-bound", "level");
    await expect(processItem(page, "Simple Example").getByTestId("process-save")).toBeEnabled();   // unsaved

    // An output: an actuator; one driven already cannot be chosen. The engine writes it (04 §0.1).
    await bind(page, "block7", "output", "out", "io2-dq[1]");
    await expect(marker(page, "out", "out")).toHaveAttribute("data-bound", "io2-dq[1]");
    other.send("network", "start", {graph: G});
    await expect.poll(() => engine.environmentReceived()).toContain('"write":{"port":"io2-dq","index":1');
    await row(page, "block6", "output", "out").click({button: "right"});
    await item(page, "bind").click();
    await expect(page.getByTestId("bind-port-name")).toHaveValue("block6_out");   // "out" is taken
    await expect(page.getByTestId("bind-channel").locator("option[value='io2-dq[1]']")).toBeDisabled();
    await expect(page.getByTestId("bind-channel")).toHaveValue("io2-dq[2]");
    // Another type than the channel's: said, and still allowed.
    await expect(page.getByTestId("bind-warning")).toHaveText(
        "block6.out gives a number, but io2-dq[2] takes true/false: every value but 0 counts as true.");
    await page.getByTestId("dialog-cancel").click();
    // An outport may drive several actuators: bound again from its marker's menu.
    await marker(page, "out", "out").click({button: "right"});
    await item(page, "bind").click();
    await expect(page.getByTestId("bind-port-name")).toHaveCount(0);
    await page.getByTestId("dialog-ok").click();
    await expect(marker(page, "out", "out")).toHaveAttribute("data-bound", "io2-dq[1], io2-dq[2]");
    await expect(marker(page, "out", "out").getByTestId("port-binding")).toHaveText("⇄ io2-dq[1] +1");

    // The inspector says where a bound input's value comes from.
    await block(page, "block1").getByTestId("title").click();
    await expect(page.getByTestId("input-value-in1").getByTestId("input-state")).toHaveText("From the environment: io1-ai[2]");

    // Unbound from the marker's menu: the port stays. Undone and redone.
    await marker(page, "in", "level").click({button: "right"});
    await expect(item(page, "bind")).toHaveCount(0);   // a bound inport has its source
    await item(page, "unbind", "io1-ai[2]").click();
    expect((await other.next(m => m.command === "unbind")).payload).toEqual({graph: G, port: "level", env: "io1-ai", index: 2});
    await expect(marker(page, "in", "level")).toHaveAttribute("data-bound", "");
    await expect(channel(page, "io1-ai[2]")).toHaveAttribute("data-bound", "");
    await page.locator("#hk-editor").click({position: {x: 5, y: 5}});
    await page.keyboard.press("Control+z");
    await expect(marker(page, "in", "level")).toHaveAttribute("data-bound", "io1-ai[2]");
    await page.keyboard.press("Control+Shift+z");
    await expect(marker(page, "in", "level")).toHaveAttribute("data-bound", "");

    // Exposing and binding was one step: undone, the port goes with its binding.
    await page.keyboard.press("Control+z");   // the unbinding
    await page.keyboard.press("Control+z");   // the second actuator
    await page.keyboard.press("Control+z");   // block7.out exposed and bound
    await expect(marker(page, "out", "out")).toHaveCount(0);
    await expect(channel(page, "io2-dq[1]")).toHaveAttribute("data-bound", "");
    await expect(marker(page, "in", "level")).toHaveAttribute("data-bound", "io1-ai[2]");
});

test("a refused binding takes back the process port made for it", async ({page, engine}) => {
    await openExample(page, engine.url);
    const other = await engine.client();
    await other.connectGraph(G);
    await row(page, "block6", "output", "out").click({button: "right"});
    await item(page, "bind").click();
    await page.getByTestId("bind-channel").selectOption("io2-dq[2]");
    // Meanwhile another user drives that channel.
    other.send("graph", "addoutport", {graph: G, node: "block5", port: "out", public: "spare"});
    await other.next(m => m.command === "addoutport");
    other.send("environment", "bind", {graph: G, port: "spare", env: "io2-dq", index: 2});
    await other.next(m => m.command === "bind");
    await page.getByTestId("dialog-ok").click();
    await expect(page.getByTestId("bind-error")).toHaveText("Actuator already driven: io2-dq[2]");
    await expect(marker(page, "out", "out")).toHaveCount(0);   // made, and taken back
    await page.getByTestId("dialog-cancel").click();
    // Nothing to undo of it.
    await page.locator("#hk-editor").click({position: {x: 5, y: 5}});
    await page.keyboard.press("Control+z");
    await expect(marker(page, "out", "spare")).toHaveAttribute("data-bound", "io2-dq[2]");
});

test("bindings are saved with the process, follow a renamed port, and come back after a restart", async ({page, engine}) => {
    await openExample(page, engine.url);
    await bind(page, "block2", "input", "in3", "temp", "temperature");
    await processItem(page, "Simple Example").getByTestId("process-save").click();
    await expect(processItem(page, "Simple Example").getByTestId("process-save")).toBeDisabled();
    const file = () => JSON.parse(readFileSync(engine.dataDir + "/bindings/" + G + ".json", "utf8"));
    expect(file()).toEqual({environment: "sim", bindings: [{port: "temperature", env: "temp"}]});
    // Renamed, the port keeps its binding (04 §4).
    await marker(page, "in", "temperature").click({button: "right"});
    await item(page, "rename-port").click();
    await page.getByTestId("port-name-field").fill("t");
    await page.getByTestId("dialog-ok").click();
    await expect(marker(page, "in", "t")).toHaveAttribute("data-bound", "temp");
    await expect(channel(page, "temp")).toHaveAttribute("data-bound", "t");
    await processItem(page, "Simple Example").getByTestId("process-save").click();
    await expect(processItem(page, "Simple Example").getByTestId("process-save")).toBeDisabled();
    expect(file()).toEqual({environment: "sim", bindings: [{port: "t", env: "temp"}]});
    await engine.restart();
    await loggedIn(page, engine.url);   // a restart ends every session
    await openProcess(page, "Simple Example");
    await expect(marker(page, "in", "t")).toHaveAttribute("data-bound", "temp");
    await expect(processItem(page, "Simple Example").getByTestId("process-save")).toBeDisabled();
});

test("a bindings file that fits is applied; one that does not opens the mapping dialog", async ({page, engine}) => {
    await openExample(page, engine.url);
    const other = await engine.client();
    for (const [command, node, port, name] of [["addinport", "block1", "in1", "level"], ["addoutport", "block7", "out", "valve"],
        ["addoutport", "block8", "out", "lamp"]]) {
        other.send("graph", command, {graph: G, node, port, public: name});
        await other.next(m => m.command === command && m.payload.name === name);
    }
    await bind(page, "block4", "input", "in3", "temp", "spare");   // replaced by the file's
    const file = (name: string, content: object) =>
        ({name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(content))});

    await page.getByTestId("env-file").setInputFiles(file("ok.json", {environment: "sim", bindings: [
        {port: "level", env: "io1-ai", index: 1}, {port: "valve", env: "io2-dq", index: 2}]}));
    await expect(page.getByTestId("env-message")).toHaveText("ok.json: 2 bindings applied");
    await expect(marker(page, "in", "level")).toHaveAttribute("data-bound", "io1-ai[1]");
    await expect(marker(page, "out", "valve")).toHaveAttribute("data-bound", "io2-dq[2]");
    await expect(marker(page, "in", "spare")).toHaveAttribute("data-bound", "");
    await expect(page.getByTestId("mapping-dialog")).toHaveCount(0);

    // Written for the emulator, with a channel and a process port this process lacks.
    await page.getByTestId("env-file").setInputFiles(file("emu.json", {environment: "emulator", bindings: [
        {port: "level", env: "io1-ai", index: 3},
        {port: "gone", env: "temp"},
        {port: "lamp", env: "io2-dq", index: 1}]}));
    const dialog = page.getByTestId("mapping-dialog");
    await expect(dialog.getByTestId("mapping-mismatch")).toContainText("“emulator”");
    const rows = dialog.getByTestId("mapping-row");
    await expect(rows.nth(0).getByTestId("mapping-problem")).toHaveText("Choose a channel");
    await expect(rows.nth(1).getByTestId("mapping-problem")).toHaveText("Choose a process port");
    await expect(rows.nth(2).getByTestId("mapping-problem")).toHaveText("");
    await expect(dialog.getByTestId("mapping-apply")).toBeDisabled();
    await rows.nth(0).getByTestId("mapping-channel").selectOption("io1-ai[2]");
    await rows.nth(1).getByTestId("mapping-port").selectOption("level");
    await expect(rows.nth(1).getByTestId("mapping-problem")).toHaveText("Input already connected: level");
    await rows.nth(1).getByTestId("mapping-skip").check();
    await dialog.getByTestId("mapping-apply").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("env-message")).toHaveText("emu.json: 2 bindings applied");
    await expect(marker(page, "in", "level")).toHaveAttribute("data-bound", "io1-ai[2]");
    await expect(marker(page, "out", "lamp")).toHaveAttribute("data-bound", "io2-dq[1]");
    await expect(marker(page, "out", "valve")).toHaveAttribute("data-bound", "");

    // Applying a file is one step.
    await page.locator("#hk-editor").click({position: {x: 5, y: 5}});
    await page.keyboard.press("Control+z");
    await expect(marker(page, "out", "valve")).toHaveAttribute("data-bound", "io2-dq[2]");
    await expect(marker(page, "out", "lamp")).toHaveAttribute("data-bound", "");
    await expect(marker(page, "in", "level")).toHaveAttribute("data-bound", "io1-ai[1]");

    // Not a bindings file; the earlier form, which bound block ports (plan task 70).
    await page.getByTestId("env-file").setInputFiles(file("bad.json", {bindings: []}));
    await expect(page.getByTestId("env-message")).toHaveText("bad.json: environment: expected a non-empty string");
    await page.getByTestId("env-file").setInputFiles(file("old.json", {environment: "sim", bindings: [
        {block: "block1", port: "in1", env: "temp"}]}));
    await expect(page.getByTestId("env-message"))
        .toHaveText("old.json: bindings[0]: block: block ports are not bound; bind a process port");
});

test("the process's bindings are saved as a bindings file", async ({page, engine}) => {
    await openExample(page, engine.url);
    await bind(page, "block1", "input", "in2", "io1-ai[1]");
    await page.getByTestId("env-toggle").click();
    const download = page.waitForEvent("download");
    await page.getByTestId("env-save").click();
    const d = await download;
    expect(d.suggestedFilename()).toBe("Simple_Example.bindings.json");
    expect(JSON.parse(readFileSync(await d.path(), "utf8")))
        .toEqual({environment: "sim", bindings: [{port: "in2", env: "io1-ai", index: 1}]});
});

test("the panel is above the inspector and collapses to its header, remembered by the browser", async ({page, engine}) => {
    await openExample(page, engine.url);
    const panel = page.getByTestId("env-panel"), toggle = page.getByTestId("env-toggle"), body = page.getByTestId("env-body");
    const inspector = page.getByTestId("inspector");
    // Collapsed until the viewer opens it.
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(body).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(body).toBeVisible();
    const [p, i, e] = [await panel.boundingBox(), await inspector.boundingBox(), await page.getByTestId("editor").boundingBox()];
    expect(p!.x).toBeGreaterThanOrEqual(e!.x + e!.width);
    expect(p!.x).toBe(i!.x);
    expect(p!.y + p!.height).toBeLessThanOrEqual(i!.y);
    // With every module open it scrolls by itself: the inspector keeps half of the column.
    for (const s of await page.getByTestId("env-module").locator("summary").all())
        await s.click();
    expect((await inspector.boundingBox())!.height).toBeGreaterThan((p!.height + i!.height) * 0.4);

    // Opened, it stays so after a reload; collapsed again too, and the device window opens
    // from the header all the same.
    await page.reload();
    await expect(body).toBeVisible();
    await toggle.click();
    await expect(body).toBeHidden();
    await page.getByTestId("env-device").click();
    await expect(page.getByTestId("device-title")).toBeVisible();
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(body).toBeHidden();
    await toggle.click();
    await expect(page.getByTestId("env-name")).toBeVisible();
    // On the process map it stays, without the inspector.
    await page.getByTestId("process-map").click();
    await expect(inspector).toHaveCount(0);
    await expect(panel).toBeVisible();
});

test.describe("without an environment", () => {
    test.use({environment: undefined});

    test("no panel and no binding in the menus", async ({page, engine}) => {
        await openExample(page, engine.url);
        await expect(page.getByTestId("env-panel")).toHaveCount(0);
        await row(page, "block1", "input", "in1").click({button: "right"});
        await expect(item(page, "set-value")).toBeVisible();
        await expect(item(page, "bind")).toHaveCount(0);
        await expect(page.getByTestId("error")).toHaveCount(0);
    });
});

// 06 §4.7: with "watch all", a bound process port's line shows its channel's value — the
// sensor's for an inport, the actuator's last written value for an outport (environment:watch,
// shared with the device window); stopping "watch all" takes them away.
test("watch all shows the bound ports' channel values", async ({page, engine}) => {
    await openExample(page, engine.url);
    await bind(page, "block1", "input", "in1", "io1-ai[2]", "level");
    await bind(page, "block7", "output", "out", "io2-dq[1]");
    const portValue = (key: string) => page.locator(`[data-testid=port-live-value][data-port="${key}"]`);
    engine.environmentSend({value: {port: "io1-ai", index: 2, value: 1.5}});
    await expect(portValue("in:level")).toHaveCount(0);      // not without "watch all"

    const box = (await block(page, "block1").boundingBox())!;
    await page.mouse.click(box.x - 10, box.y - 10, {button: "right"});
    await item(page, "watch-all").click();
    await expect(portValue("in:level")).toHaveText("1.5");
    await expect(portValue("in:level")).toHaveAttribute("title", "Live value of io1-ai[2]");
    engine.environmentSend({value: {port: "io1-ai", index: 2, value: 3.25}});
    await expect(portValue("in:level")).toHaveText("3.25");
    // The outport: the actuator's value, once the started process has written it.
    await expect(portValue("out:out")).toHaveCount(0);
    const other = await engine.client();
    other.send("network", "start", {graph: G});
    await expect(portValue("out:out")).toHaveText("true");
    // A long value too fits between the marker and the process (06 §4.8).
    engine.environmentSend({value: {port: "io1-ai", index: 2, value: -1234.5678}});
    await expect(portValue("in:level")).toHaveText("-1234.5678");
    const markerBox = (await marker(page, "in", "level").boundingBox())!;
    const label = (await portValue("in:level").locator("span").boundingBox())!;
    expect(label.x).toBeGreaterThan(markerBox.x + markerBox.width);
    const lefts = await page.locator("[data-testid=node], [data-testid=value-node]")
        .evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().left));
    expect(label.x + label.width).toBeLessThan(Math.min(...lefts));

    await page.mouse.click(box.x - 10, box.y - 10, {button: "right"});
    await item(page, "unwatch-all").click();
    await expect(page.getByTestId("port-live-value")).toHaveCount(0);
});

// Plan task 69: the user's names of the channels, for everyone, kept by the engine.
test("a channel is named; the name shows wherever the channel does, and stays after a restart", async ({page, engine}) => {
    await openExample(page, engine.url);
    await bind(page, "block1", "input", "in1", "io1-ai[2]", "level");
    const other = await engine.client();
    await page.getByTestId("env-toggle").click();
    const module = page.getByTestId("env-module").nth(1);
    await module.locator("summary").click();
    const ch = channel(page, "io1-ai[2]");
    const rename = async (text: string, key: string) => {
        await ch.hover();
        await ch.getByTestId("env-rename").click();
        await expect(ch.getByTestId("env-name-input")).toBeFocused();
        await ch.getByTestId("env-name-input").fill(text);
        await page.keyboard.press(key);
        await expect(ch.getByTestId("env-name-input")).toHaveCount(0);
    };
    await rename(" Boiler temperature ", "Enter");
    expect((await other.next(m => m.command === "setname")).payload).toEqual({env: "io1-ai", index: 2, name: "Boiler temperature"});
    await expect(ch.getByTestId("env-channel-name")).toHaveText("Boiler temperature");
    await rename("Something else", "Escape");
    await expect(ch.getByTestId("env-channel-name")).toHaveText("Boiler temperature");

    // The marker, its tooltip, the inspector and the bind dialog; the channel itself is as before.
    await expect(marker(page, "in", "level").getByTestId("port-binding")).toHaveText("⇄ io1-ai[2] Boiler temperature");
    await expect(marker(page, "in", "level")).toHaveAttribute("data-bound", "io1-ai[2]");
    await expect(marker(page, "in", "level")).toHaveAttribute("title", /from the environment: io1-ai\[2] Boiler temperature$/);
    await block(page, "block1").getByTestId("title").click();
    await expect(page.getByTestId("input-value-in1").getByTestId("input-state"))
        .toHaveText("From the environment: io1-ai[2] Boiler temperature");
    // Another client's change shows; a name for a port with a single channel.
    other.send("environment", "setname", {env: "temp", name: "Outdoors"});
    await expect(channel(page, "temp").getByTestId("env-channel-name")).toHaveText("Outdoors");
    other.send("environment", "setname", {env: "io2-dq", index: 2, name: "Pump"});
    await expect(channel(page, "io2-dq[2]").getByTestId("env-channel-name")).toHaveText("Pump");
    await row(page, "block6", "output", "out").click({button: "right"});
    await item(page, "bind").click();
    await expect(page.getByTestId("bind-channel").locator("option[value='io2-dq[2]']")).toHaveText("io2-dq[2] Pump");
    await page.getByTestId("dialog-cancel").click();

    // Kept by the engine without saving any process.
    await engine.restart();
    await loggedIn(page, engine.url);
    await expect(ch.getByTestId("env-channel-name")).toHaveText("Boiler temperature");
    await expect(channel(page, "temp").getByTestId("env-channel-name")).toHaveText("Outdoors");
    await module.locator("summary").click();
    await rename("", "Tab");
    await expect(ch.getByTestId("env-channel-name")).toHaveCount(0);
});

test("a viewer sees the names but cannot give them", async ({page, engine}) => {
    const editor = await engine.client();
    editor.send("environment", "setname", {env: "io2-dq", index: 1, name: "Pump"});
    await editor.next(m => m.command === "setname");
    await loggedIn(page, engine.url, VIEWER);
    await expect(channel(page, "io2-dq[1]").getByTestId("env-channel-name")).toHaveText("Pump");
    await expect(page.getByTestId("env-rename")).toHaveCount(0);
});
