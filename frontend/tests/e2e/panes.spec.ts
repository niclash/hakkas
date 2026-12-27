// SPDX-License-Identifier: GPL-2.0-only
import type {Page} from "@playwright/test";
import {expect, test} from "./fixtures";
import {blocks, loggedIn, openProcess} from "./ui";

// 06 §4.19: the panes beside the canvas are open, collapsed into the page's edge, or automatic.

const width = async (page: Page) => (await page.getByTestId("editor").boundingBox())!.width;
const pane = (page: Page, side: string) => page.getByTestId("pane-" + side);

test("a pane collapses into the wall and gives its room to the canvas, remembered over a reload", async ({page, engine}) => {
    await page.setViewportSize({width: 1000, height: 800});
    await loggedIn(page, engine.url);
    await openProcess(page, "Simple Example");
    const full = await width(page);
    await page.getByTestId("pane-toggle-left").click();
    await expect(page.getByTestId("processes-toggle")).toBeHidden();
    expect(await width(page)).toBeGreaterThan(full + 200);
    await page.getByTestId("pane-toggle-right").click();
    await expect(page.getByTestId("inspector")).toBeHidden();
    expect(await width(page)).toBeGreaterThan(940);
    // Pointing at a collapsed pane's edge does nothing.
    await page.mouse.move(500, 400);
    await page.getByTestId("pane-edge-left").hover({position: {x: 8, y: 300}});
    await page.waitForTimeout(400);
    await expect(pane(page, "left")).toHaveAttribute("data-shown", "false");

    await page.reload();
    await expect(page.getByTestId("editor")).toBeVisible();
    await expect(pane(page, "left")).toHaveAttribute("data-shown", "false");
    await page.getByTestId("pane-toggle-left").click();
    await page.getByTestId("pane-toggle-right").click();
    await expect(page.getByTestId("processes-toggle")).toBeVisible();
    await expect(page.getByTestId("inspector")).toBeVisible();
    expect(await width(page)).toBe(full);
});

test("an automatic pane comes out over the canvas at the edge and goes in again", async ({page, engine}) => {
    await loggedIn(page, engine.url);
    await openProcess(page, "Simple Example");
    await page.getByTestId("pane-auto-left").click();
    await expect(pane(page, "left")).toHaveAttribute("data-shown", "true");
    await page.mouse.move(600, 400);
    await expect(pane(page, "left")).toHaveAttribute("data-shown", "false");
    const w = await width(page);

    const edge = page.getByTestId("pane-edge-left");
    await edge.hover({position: {x: 8, y: 300}});
    await expect(page.getByTestId("process-new")).toBeVisible();
    expect(await width(page)).toBe(w);
    // A field being filled in keeps it; a click on the canvas does not.
    await page.getByTestId("palette-search").click();
    await page.getByTestId("palette-search").fill("Not");
    await page.mouse.move(700, 500, {steps: 5});
    await page.waitForTimeout(500);
    await expect(pane(page, "left")).toHaveAttribute("data-shown", "true");
    await page.mouse.click(700, 60);
    await expect(pane(page, "left")).toHaveAttribute("data-shown", "false");

    // A dialog opened from it stays when it has gone in.
    await edge.hover({position: {x: 8, y: 300}});
    await page.getByTestId("process-new").click();
    await page.mouse.move(700, 500);
    await expect(page.locator("#newProcessName")).toBeVisible();
    await page.getByTestId("dialog-cancel").click();
    await page.mouse.move(700, 510);
    await expect(pane(page, "left")).toHaveAttribute("data-shown", "false");

    // Once more on its button keeps it open.
    await page.getByTestId("pane-auto-left").click();
    await expect(pane(page, "left")).toHaveAttribute("data-mode", "open");
});

test("a block type is dragged out of an automatic pane onto what was under it", async ({page, engine}) => {
    await loggedIn(page, engine.url);
    await openProcess(page, "Simple Example");
    const before = await blocks(page).count();
    await page.getByTestId("pane-auto-left").click();
    const entry = page.locator("[data-testid=block-type][data-type=\"logic/Not\"]");
    await entry.scrollIntoViewIfNeeded();
    // Out past the pane, which goes in, then back to where it was.
    await entry.hover();
    await page.mouse.down();
    await page.mouse.move(400, 500, {steps: 5});
    await page.mouse.move(620, 550, {steps: 5});
    await expect(pane(page, "left")).toHaveAttribute("data-shown", "false");
    await page.mouse.move(120, 600, {steps: 5});
    await page.mouse.up();
    await expect(blocks(page)).toHaveCount(before + 1);
    await expect(pane(page, "left")).toHaveAttribute("data-shown", "false");
});
