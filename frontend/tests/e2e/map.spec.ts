// SPDX-License-Identifier: GPL-2.0-only
import type {Page} from "@playwright/test";
import {readFileSync} from "node:fs";
import {expect, test, VIEWER} from "./fixtures";
import {EXAMPLE_GRAPH} from "./paths";
import {backUp, loggedIn, processItem} from "./ui";

// 06 §4.17 (plan task 79): the process map — every process with its ports, the links between
// them (02 §3.8), drawn, pulled and deleted through the engine, undone, followed from another
// client; a process opened from it; its address.

const P = {id: "p", name: "Producer", description: "Makes a value", blocks: {s: {component: "math/Add2", metadata: {x: 0, y: 0}}},
    connections: [], inports: [], outports: [{name: "o", block: "s", port: "out"}]};
const Q = {id: "q", name: "Consumer", blocks: {t: {component: "math/Add2", metadata: {x: 0, y: 0}}},
    connections: [{src: {data: 1}, tgt: {block: "t", port: "in2"}}],
    inports: [{name: "i", block: "t", port: "in1"}, {name: "i2", block: "t", port: "in2"}], outports: []};
const LINK = {src: {graph: "p", port: "o"}, tgt: {graph: "q", port: "i"}};

// A path second: two objects first would be read as Playwright's [value, options].
test.use({graphs: [P, EXAMPLE_GRAPH, Q]});

const map = (page: Page) => page.getByTestId("map");
const node = (page: Page, graph: string) => page.locator(`[data-testid=map-process][data-graph="${graph}"]`);
const socket = (page: Page, graph: string, side: "in" | "out", port: string) =>
    node(page, graph).locator(`[data-testid=map-${side}port][data-port="${port}"]`).getByTestId("map-socket");
const link = (page: Page, name: string) => page.locator(`[data-testid=map-link][data-link="${name}"]`);

async function openMap(page: Page) {
    await page.getByTestId("process-map").click();
    await expect(map(page)).toHaveAttribute("data-settled", "true");
}

async function drag(page: Page, from: ReturnType<typeof socket>, to: ReturnType<typeof socket>) {
    await from.hover();
    await page.mouse.down();
    await to.hover();
    await page.mouse.up();
}

test("shows every process with its ports; a link drawn, followed, undone and deleted", async ({page, engine}) => {
    await loggedIn(page, engine.url);
    await openMap(page);
    await expect(page).toHaveURL(/\/\?map$/);
    await expect(page).toHaveTitle("Process map — Hakkas");
    await expect(page.getByTestId("inspector")).toHaveCount(0);
    await expect(page.getByTestId("map-process")).toHaveCount(3);
    await expect(node(page, "p").getByTestId("map-process-name")).toHaveText("Producer");
    await expect(node(page, "p")).toHaveAttribute("title", "Makes a value");
    await expect(node(page, "q").getByTestId("map-inport")).toHaveText(["i", "i2"]);
    await expect(node(page, "p").getByTestId("map-outport")).toHaveText(["o"]);

    const other = await engine.client();
    await drag(page, socket(page, "p", "out", "o"), socket(page, "q", "in", "i"));
    expect((await other.next(m => m.protocol === "link" && m.command === "add")).payload).toEqual(LINK);
    await expect(link(page, "p.o>q.i")).toHaveCount(1);

    // Undone and redone (06 §4.13): the map's own steps.
    await page.keyboard.press("Control+z");
    expect((await other.next(m => m.protocol === "link" && m.command === "remove")).payload).toEqual(LINK);
    await expect(link(page, "p.o>q.i")).toHaveCount(0);
    await page.keyboard.press("Control+Shift+z");
    await other.next(m => m.protocol === "link" && m.command === "add");
    await expect(link(page, "p.o>q.i")).toHaveCount(1);

    // An inport with a value is refused, with the engine's message.
    await drag(page, socket(page, "p", "out", "o"), socket(page, "q", "in", "i2"));
    await expect(page.getByTestId("error")).toContainText("Input already connected: q.i2");
    await expect(page.locator("[data-testid=map-link]")).toHaveCount(1);

    // Deleted from its menu.
    await link(page, "p.o>q.i").locator("path").first().click({button: "right"});
    await page.getByTestId("context-menu").locator('[data-action="delete-link"]').click();
    await other.next(m => m.protocol === "link" && m.command === "remove");
    await expect(link(page, "p.o>q.i")).toHaveCount(0);

    // Another client's link, its port renamed (the link ends), a new process.
    await other.command("link", "add", LINK);
    await expect(link(page, "p.o>q.i")).toHaveCount(1);
    await other.connectGraph("q");
    await other.command("graph", "renameinport", {graph: "q", from: "i", to: "input"});
    await expect(link(page, "p.o>q.i")).toHaveCount(0);
    await expect(node(page, "q").getByTestId("map-inport")).toHaveText(["input", "i2"]);
    await other.command("runtime", "new_graph", {graph: "r", name: "Third"});
    await expect(page.getByTestId("map-process")).toHaveCount(4);
});

// 02 §3.8 link:watch: the values of every process's links, while the map is shown.
test("each link shows its live value, also of a link made meanwhile", async ({page, engine}) => {
    const other = await engine.client();
    const set = async (node: string, graph: string, data: number) => {
        await other.connectGraph(graph);
        await other.command("graph", "addinitial", {graph, src: {data}, tgt: {node, port: "in1"}});
    };
    const value = (name: string) => page.locator(`[data-testid=map-link-value][data-link="${name}"]`);
    await other.command("graph", "addoutport", {graph: "q", public: "back", node: "t", port: "out"});
    await other.command("graph", "addinport", {graph: "p", public: "in", node: "s", port: "in2"});
    await other.command("link", "add", LINK);
    for (const graph of ["p", "q"]) {
        other.send("network", "start", {graph});
        await other.next(m => m.command === "started" && m.payload.graph === graph);
    }
    await set("s", "p", 20.123456);
    await loggedIn(page, engine.url);
    await openMap(page);
    await expect(value("p.o>q.i")).toHaveText("20.1235");
    // In the middle of its line.
    const [line, label] = [await link(page, "p.o>q.i").locator("path").first().boundingBox(), await value("p.o>q.i").locator("span").boundingBox()];
    expect(Math.abs(line!.x + line!.width / 2 - label!.x - label!.width / 2)).toBeLessThan(3);
    expect(Math.abs(line!.y + line!.height / 2 - label!.y - label!.height / 2)).toBeLessThan(3);

    await set("s", "p", 3);
    await expect(value("p.o>q.i")).toHaveText("3");
    // A stopped process's link keeps its last value.
    other.send("network", "stop", {graph: "p"});
    await set("s", "p", 8);
    await expect(node(page, "p").getByTestId("map-process-state")).not.toHaveClass(/running/);
    await expect(value("p.o>q.i")).toHaveText("3");

    // Another process's link, made while the map is shown: 3 + 1.
    await other.command("link", "add", {src: {graph: "q", port: "back"}, tgt: {graph: "p", port: "in"}});
    await expect(value("q.back>p.in")).toHaveText("4");

    // Closed and opened again.
    await processItem(page, "Consumer").click();
    await expect(map(page)).toHaveCount(0);
    await openMap(page);
    await expect(value("p.o>q.i")).toHaveText("3");
    await expect(value("q.back>p.in")).toHaveText("4");
    await expect(page.getByTestId("error")).toHaveCount(0);
});

test("a double-click opens a process; back returns to the map", async ({page, engine}) => {
    await loggedIn(page, engine.url);
    await openMap(page);
    await node(page, "q").getByTestId("map-process-name").dblclick();
    await expect(processItem(page, "Consumer")).toHaveClass(/active/);
    await expect(page.getByTestId("editor")).toBeVisible();
    await expect(map(page)).toHaveCount(0);
    await expect(page).toHaveURL(/process=q/);
    await page.goBack();
    await expect(map(page)).toHaveAttribute("data-settled", "true");
    await page.goForward();
    await expect(page.getByTestId("editor")).toBeVisible();
    await expect(processItem(page, "Consumer")).toHaveClass(/active/);

    // A process's menu opens it too.
    await openMap(page);
    await node(page, "p").getByTestId("map-process-name").click({button: "right"});
    await page.getByTestId("context-menu").locator('[data-action="open-process"]').click();
    await expect(processItem(page, "Producer")).toHaveClass(/active/);
    await expect(map(page)).toHaveCount(0);
});

test.describe("a viewer", () => {
    test("sees the map and its links, and cannot draw one", async ({page, engine}) => {
        const other = await engine.client();
        await other.command("link", "add", LINK);
        await loggedIn(page, engine.url, VIEWER);
        await openMap(page);
        await expect(link(page, "p.o>q.i")).toHaveCount(1);
        await drag(page, socket(page, "p", "out", "o"), socket(page, "q", "in", "i2"));
        await page.waitForTimeout(300);
        await expect(page.locator("[data-testid=map-link]")).toHaveCount(1);
        await link(page, "p.o>q.i").locator("path").first().click({button: "right"});
        await expect(page.getByTestId("context-menu")).toHaveCount(0);
    });
});

// 06 §4.16: a backup holds the links and a restore makes them; a process deployed again keeps its
// links, which deleting it (to replace it) would end.
test("links in a backup and a restore; a replaced process keeps its links", async ({page, engine}) => {
    const other = await engine.client();
    await other.command("link", "add", LINK);
    await loggedIn(page, engine.url);
    const downloaded = async (click: () => Promise<void>) => {
        const download = page.waitForEvent("download");
        await click();
        return JSON.parse(readFileSync(await (await download).path(), "utf8"));
    };
    const upload = async (file: object) => {
        await page.getByTestId("process-upload-file").setInputFiles({name: "x.json", mimeType: "application/json",
            buffer: Buffer.from(JSON.stringify(file))});
        await expect(page.getByTestId("transfer-upload")).toBeEnabled();
        await expect(page.getByTestId("transfer-links")).toHaveText("1 link between processes made afterwards");
        await page.getByTestId("transfer-upload").click();
        await expect(page.locator('[data-testid=transfer-report][data-id="p.o → q.i"]')).toContainText("done");
        await page.getByTestId("transfer-close").click();
    };
    const links = async () => {
        other.send("link", "list", {});
        return (await other.next(m => m.protocol === "link" && m.command === "links")).payload.links;
    };

    const backup = await downloaded(() => backUp(page));
    expect(backup.links).toEqual([LINK]);
    const consumer = await downloaded(async () => {
        await processItem(page, "Consumer").hover();
        await processItem(page, "Consumer").getByTestId("process-download").click();
    });
    expect(consumer.links).toBeUndefined();

    // Consumer deployed again: replaced, and its link made again.
    await upload(consumer);
    expect(await links()).toEqual([LINK]);

    // Both deleted, then the backup restored.
    for (const [graph, name] of [["p", "Producer"], ["q", "Consumer"]]) {
        other.send("runtime", "delete_graph", {id: graph, name});
        await other.next(m => m.command === "delete_graph" && m.payload.graph === graph);
    }
    expect(await links()).toEqual([]);
    await upload(backup);
    expect(await links()).toEqual([LINK]);
});

// The I/O on the map: the modules' boxes, and the bindings as lines like the links'.
test("moves around as the process editor: a right drag from anywhere, the wheel; the menu on release in place", async ({page, engine}) => {
    await loggedIn(page, engine.url);
    await openMap(page);
    await expect(map(page)).toHaveAttribute("data-settled", "true");
    const p = node(page, "p"), name = p.getByTestId("map-process-name");
    const canvas = (await map(page).boundingBox())!;
    const at = async () => (await p.boundingBox())!;
    const pan = async (x: number, y: number, button: "left" | "right") => {
        const before = await at();
        await page.mouse.move(x, y);
        await page.mouse.down({button});
        await page.mouse.move(x + 60, y + 40, {steps: 5});
        await page.mouse.up({button});
        await expect.poll(async () => { const a = await at(); return [Math.round(a.x - before.x), Math.round(a.y - before.y)]; }).toEqual([60, 40]);
        await expect(page.getByTestId("context-menu")).toHaveCount(0);
    };
    const middle = async (l: ReturnType<typeof node>) => { const b = (await l.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };
    await pan(canvas.x + 20, canvas.y + 20, "right");
    await pan(canvas.x + 20, canvas.y + 20, "left");
    await pan(...await middle(name), "right");
    await pan(...await middle(socket(page, "p", "out", "o")), "right");
    await expect(page.locator("#hk-map svg")).toHaveCount(0);      // no line in hand

    const before = await at();
    await page.mouse.wheel(30, 50);
    await expect.poll(async () => Math.round((await at()).y - before.y)).toBe(-50);
    expect((await at()).width).toBeCloseTo(before.width, 1);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await at()).width).toBeGreaterThan(before.width * 1.05);

    await name.click({button: "right"});
    await expect(page.getByTestId("context-menu").locator('[data-action="open-process"]')).toBeVisible();
});

test.describe("with an environment", () => {
    test.use({environment: {
        name: "sim",
        outPorts: [{id: "io1-ai", type: "number", addressable: true, count: 2, unit: "V"}],
        inPorts: [{id: "io2-aq", type: "number", addressable: true, count: 2}],
        modules: [{slot: 1, name: "C AIV", type: "c_aiv", ports: ["io1-ai"]}, {slot: 2, type: "c_aqv", ports: ["io2-aq"]}],
    }});

    const SENSOR = {graph: "q", port: "i", env: "io1-ai", index: 1};
    const ACTUATOR = {graph: "p", port: "o", env: "io2-aq", index: 2};
    const channel = (page: Page, label: string) => page.locator(`[data-testid=map-env-channel][data-channel="${label}"]`);
    const channelSocket = (page: Page, label: string) => channel(page, label).getByTestId("map-socket");
    const value = (page: Page, name: string) => page.locator(`[data-testid=map-link-value][data-link="${name}"]`);
    const settled = (page: Page) => expect(map(page)).toHaveAttribute("data-settled", "true");

    test("the bound channels and their values, drawn like links, on either side", async ({page, engine}) => {
        const other = await engine.client();
        await other.command("environment", "bind", SENSOR);
        await other.command("environment", "bind", ACTUATOR);
        await other.command("environment", "setname", {env: "io1-ai", index: 1, name: "Boiler"});
        engine.environmentSend({value: {port: "io1-ai", index: 1, value: 20.123456}});
        await loggedIn(page, engine.url);
        await openMap(page);
        await expect(page.getByTestId("map-env-name")).toHaveText(["Boiler", "io2-aq[2]"]);
        await expect(channel(page, "io1-ai[1]")).toHaveAttribute("title", "io1-ai[1] Boiler, a sensor of IO1: C AIV");
        await expect(link(page, "io1-ai[1]>q.i")).toHaveAttribute("data-kind", "binding");
        await expect(link(page, "p.o>io2-aq[2]")).toHaveCount(1);
        await expect(value(page, "io1-ai[1]>q.i")).toHaveText("20.1235");
        engine.environmentSend({value: {port: "io1-ai", index: 1, value: 3}});
        await expect(value(page, "io1-ai[1]>q.i")).toHaveText("3");
        // The value written to the actuator, once the process runs.
        other.send("network", "start", {graph: "p"});
        await other.connectGraph("p");
        await other.command("graph", "addinitial", {graph: "p", src: {data: 7}, tgt: {node: "s", port: "in1"}});
        await expect(value(page, "p.o>io2-aq[2]")).toHaveText("7");
        const x = async (l: ReturnType<typeof socket>) => (await l.boundingBox())!.x;
        for (const graph of ["p", "q"]) {
            expect(await x(channel(page, "io1-ai[1]"))).toBeLessThan(await x(node(page, graph)));
            expect(await x(channel(page, "io2-aq[2]"))).toBeGreaterThan(await x(node(page, graph)));
        }
        // Level with its port, also when the process is dragged; not dragged itself (as §4.8).
        const middle = async (l: ReturnType<typeof socket>) => { const b = (await l.boundingBox())!; return b.y + b.height / 2; };
        const level = async () => Math.abs(await middle(channel(page, "io1-ai[1]")) - await middle(socket(page, "q", "in", "i")));
        await expect.poll(level).toBeLessThan(2);
        const before = (await channel(page, "io1-ai[1]").boundingBox())!;
        await page.mouse.move(before.x + 40, before.y + before.height / 2);
        await page.mouse.down();
        await page.mouse.move(before.x + 90, before.y + 80, {steps: 4});
        await page.mouse.up();
        expect(await channel(page, "io1-ai[1]").boundingBox()).toEqual(before);
        const title = (await node(page, "q").getByTestId("map-process-name").boundingBox())!;
        await page.mouse.move(title.x + 5, title.y + 5);
        await page.mouse.down();
        await page.mouse.move(title.x + 5, title.y + 75, {steps: 4});
        await page.mouse.up();
        await expect.poll(level).toBeLessThan(2);
        expect((await channel(page, "io1-ai[1]").boundingBox())!.y).toBeGreaterThan(before.y + 50);
    });

    test("a binding drawn, undone, pulled off and unbound; another client's", async ({page, engine}) => {
        await loggedIn(page, engine.url);
        // From a process: the bindings of the others are told all the same (02 §4.1).
        await processItem(page, "Producer").click();
        await expect(page.getByTestId("editor")).toBeVisible();
        await openMap(page);
        await expect(page.getByTestId("map-env-channel")).toHaveCount(0);
        await page.getByTestId("map-all-channels").click();
        await expect(page.getByTestId("map-env-channel")).toHaveCount(4);
        await settled(page);

        const other = await engine.client();
        const bound = async (command: string) => (await other.next(m => m.protocol === "environment" && m.command === command)).payload;
        await drag(page, channelSocket(page, "io1-ai[1]"), socket(page, "q", "in", "i"));
        expect(await bound("bind")).toEqual(SENSOR);
        await expect(link(page, "io1-ai[1]>q.i")).toHaveCount(1);
        await settled(page);
        await drag(page, socket(page, "p", "out", "o"), channelSocket(page, "io2-aq[2]"));
        expect(await bound("bind")).toEqual(ACTUATOR);
        await expect(link(page, "p.o>io2-aq[2]")).toHaveCount(1);
        await settled(page);

        await page.keyboard.press("Control+z");
        expect(await bound("unbind")).toEqual(ACTUATOR);
        await expect(link(page, "p.o>io2-aq[2]")).toHaveCount(0);
        await page.keyboard.press("Control+z");
        expect(await bound("unbind")).toEqual(SENSOR);
        await expect(link(page, "io1-ai[1]>q.i")).toHaveCount(0);
        await page.keyboard.press("Control+Shift+z");
        expect(await bound("bind")).toEqual(SENSOR);
        await expect(link(page, "io1-ai[1]>q.i")).toHaveCount(1);
        await settled(page);

        // Refused by the engine: the input has a fixed value.
        await drag(page, channelSocket(page, "io1-ai[1]"), socket(page, "q", "in", "i2"));
        await expect(page.getByTestId("error")).toContainText("Input already connected: i2");
        // Not a line at all: a sensor straight to an actuator.
        await drag(page, channelSocket(page, "io1-ai[2]"), channelSocket(page, "io2-aq[1]"));
        await expect(page.getByTestId("map-notice")).toHaveText("A sensor drives an actuator only through a process");
        await expect(page.getByTestId("map-link")).toHaveCount(1);

        // Pulled off its input and dropped on the empty map.
        await socket(page, "q", "in", "i").hover();
        await page.mouse.down();
        const box = (await map(page).boundingBox())!;
        await page.mouse.move(box.x + 30, box.y + box.height - 30, {steps: 5});
        await page.mouse.up();
        expect(await bound("unbind")).toEqual(SENSOR);
        await expect(page.getByTestId("map-link")).toHaveCount(0);

        // Another client's, of a process this tab does not follow; unbound from its menu.
        await other.command("environment", "bind", SENSOR);
        await expect(link(page, "io1-ai[1]>q.i")).toHaveCount(1);
        await settled(page);
        await page.getByTestId("map-all-channels").click();
        await expect(page.getByTestId("map-env-channel")).toHaveText(["→io1-ai[1]"]);
        await settled(page);
        await link(page, "io1-ai[1]>q.i").locator("path").first().click({button: "right"});
        await page.getByTestId("context-menu").locator('[data-action="delete-binding"]').click();
        expect(await bound("unbind")).toEqual(SENSOR);
        await expect(page.getByTestId("map-env-channel")).toHaveCount(0);

        // A line dropped on a taken input takes its place, in two steps.
        await other.command("environment", "bind", SENSOR);
        await expect(link(page, "io1-ai[1]>q.i")).toHaveCount(1);
        await settled(page);
        await drag(page, socket(page, "p", "out", "o"), socket(page, "q", "in", "i"));
        expect(await bound("unbind")).toEqual(SENSOR);
        expect((await other.next(m => m.protocol === "link" && m.command === "add")).payload).toEqual(LINK);
        await expect(link(page, "p.o>q.i")).toHaveCount(1);
        await expect(link(page, "io1-ai[1]>q.i")).toHaveCount(0);
        await page.keyboard.press("Control+z");
        await expect(link(page, "p.o>q.i")).toHaveCount(0);
        await page.keyboard.press("Control+z");
        await expect(link(page, "io1-ai[1]>q.i")).toHaveCount(1);
        await other.command("environment", "unbind", SENSOR);

        // A removed port takes its binding with it, and does not bring it back.
        await other.command("environment", "bind", ACTUATOR);
        await other.command("graph", "removeoutport", {graph: "p", public: "o"});
        await other.command("graph", "addoutport", {graph: "p", public: "o", node: "s", port: "out"});
        await expect(node(page, "p").getByTestId("map-outport")).toHaveText(["o"]);
        await settled(page);
        await expect(page.getByTestId("map-env-channel")).toHaveCount(0);
    });
});
