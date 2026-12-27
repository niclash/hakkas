// SPDX-License-Identifier: GPL-2.0-only
import type {Page} from "@playwright/test";
import {expect, test, VIEWER} from "./fixtures";
import {EXAMPLE_GRAPH} from "./paths";
import {block, blocks, loggedIn, openProcess} from "./ui";

// 06 §4.18: links between processes from inside a process — made from a block port's menu (exposing
// it first) or a process port's, shown on the markers and in the inspector, undone.

const P = {id: "p", name: "Producer", blocks: {s: {component: "math/Add2", metadata: {x: 0, y: 0}}},
    connections: [], inports: [], outports: []};
const Q = {id: "q", name: "Consumer", blocks: {t: {component: "math/Add2", metadata: {x: 0, y: 0}}},
    connections: [{src: {data: 1}, tgt: {block: "t", port: "in2"}}],
    inports: [{name: "i", block: "t", port: "in1"}, {name: "i2", block: "t", port: "in2"}], outports: []};
const LINK = {src: {graph: "p", port: "out"}, tgt: {graph: "q", port: "i"}};

// A path second: two objects first would be read as Playwright's [value, options].
test.use({graphs: [P, EXAMPLE_GRAPH, Q]});

const item = (page: Page, action: string) => page.getByTestId("context-menu").locator(`[data-action="${action}"]`);
const row = (page: Page, id: string, side: "input" | "output", port: string) =>
    block(page, id).getByTestId(side + "-" + port).getByTestId(side + "-title");
const marker = (page: Page, direction: "in" | "out", name: string) =>
    page.locator(`[data-testid=port-node][data-direction="${direction}"][data-name="${name}"]`);
const end = (graph: string, port: string) => JSON.stringify([graph, port]);

async function open(page: Page, url: string, name: string) {
    await loggedIn(page, url);
    await openProcess(page, name);
    await expect(blocks(page)).toHaveCount(1);
}

test("an output is exposed and linked in one step; the other side shows it; undone and redone", async ({page, engine}) => {
    await open(page, engine.url, "Producer");
    const other = await engine.client();
    await row(page, "s", "output", "out").click({button: "right"});
    await item(page, "link").click();
    await expect(page.getByTestId("link-port-name")).toHaveValue("out");
    await expect(page.getByTestId("link-end")).toHaveValue(end("q", "i"));
    await page.getByTestId("dialog-ok").click();
    expect((await other.next(m => m.protocol === "link" && m.command === "add")).payload).toEqual(LINK);
    await expect(page.getByTestId("link-end")).toHaveCount(0);
    await expect(marker(page, "out", "out")).toHaveAttribute("data-linked", "Consumer.i");
    await expect(marker(page, "out", "out").getByTestId("port-binding")).toHaveText("⇄ Consumer.i");

    // One step: the port and the link.
    await page.locator("#hk-editor").click({position: {x: 5, y: 5}});
    await page.keyboard.press("Control+z");
    await expect(marker(page, "out", "out")).toHaveCount(0);
    await page.keyboard.press("Control+Shift+z");
    await expect(marker(page, "out", "out")).toHaveAttribute("data-linked", "Consumer.i");

    // A target already fed cannot be chosen again.
    await marker(page, "out", "out").click({button: "right"});
    await item(page, "link").click();
    await expect(page.getByTestId("link-end").locator("option").first()).toBeDisabled();
    await expect(page.getByTestId("link-end").locator("option").first()).toHaveText("Consumer.i — fed by Producer.out");
    await page.getByTestId("dialog-cancel").click();

    // The port removed and brought back: its link too.
    await marker(page, "out", "out").click({button: "right"});
    await item(page, "remove-port").click();
    await expect(marker(page, "out", "out")).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expect(marker(page, "out", "out")).toHaveAttribute("data-linked", "Consumer.i");

    // The value arrives in the other process.
    other.send("network", "start", {graph: "p"});
    other.send("network", "start", {graph: "q"});
    await other.command("graph", "addinitial", {graph: "p", tgt: {node: "s", port: "in1"}, src: {data: 7}});
    await openProcess(page, "Consumer");
    await expect(marker(page, "in", "i").getByTestId("port-binding")).toHaveText("⇄ Producer.out");
    await block(page, "t").getByTestId("title").click();
    await expect(page.getByTestId("input-value-in1").getByTestId("input-state")).toHaveText("From another process: Producer.out");
    const box = (await block(page, "t").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y - 30, {button: "right"});
    await item(page, "watch-all").click();
    await expect(page.getByTestId("port-connection").getByTestId("live-value")).toHaveText("7");

    // Unlinked from the block input's menu; undone.
    await row(page, "t", "input", "in1").click({button: "right"});
    await expect(item(page, "bind")).toHaveCount(0);
    await item(page, "unlink").click();
    expect((await other.next(m => m.protocol === "link" && m.command === "remove"
        && (m.payload as any).src.port === "out")).payload).toEqual(LINK);
    await expect(marker(page, "in", "i")).toHaveAttribute("data-linked", "");
    await page.locator("#hk-editor").click({position: {x: 5, y: 5}});
    await page.keyboard.press("Control+z");
    await expect(marker(page, "in", "i")).toHaveAttribute("data-linked", "Producer.out");
});

test("a refused link takes back the port made for it; without ports the dialog says what to do", async ({page, engine}) => {
    await open(page, engine.url, "Producer");
    await row(page, "s", "input", "in1").click({button: "right"});
    await item(page, "link").click();
    await expect(page.getByTestId("link-none")).toContainText("Expose as process output");
    await page.getByTestId("dialog-cancel").click();

    await row(page, "s", "output", "out").click({button: "right"});
    await item(page, "link").click();
    await page.getByTestId("link-end").selectOption(end("q", "i2"));   // has a fixed value
    await page.getByTestId("dialog-ok").click();
    await expect(page.getByTestId("link-error")).toHaveText("Input already connected: q.i2");
    await expect(page.getByTestId("port-node")).toHaveCount(0);
    await expect(page.getByTestId("error")).toHaveCount(0);
});

test("a viewer sees links and cannot make them", async ({page, engine}) => {
    const other = await engine.client();
    await other.command("graph", "addoutport", {graph: "p", node: "s", port: "out", public: "out"});
    await other.command("link", "add", LINK);
    await loggedIn(page, engine.url, VIEWER);
    await openProcess(page, "Producer");
    await expect(marker(page, "out", "out")).toHaveAttribute("data-linked", "Consumer.i");
    await row(page, "s", "output", "out").click({button: "right"});
    await expect(item(page, "link")).toHaveCount(0);
    await expect(item(page, "unlink")).toHaveCount(0);
});
