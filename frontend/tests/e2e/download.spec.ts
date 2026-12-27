// SPDX-License-Identifier: GPL-2.0-only
import type {Page} from "@playwright/test";
import {readFileSync} from "node:fs";
import {expect, test} from "./fixtures";
import {loggedIn, openProcess} from "./ui";

// 06 §4.16: the Download dialog: processes, their bindings, and the environment as a file for the
// Colibri emulator.

const G = "0826152e-3014-4c89-9380-ec4991a76af2";

async function save(page: Page, files: number): Promise<Record<string, any>> {
    const got: Record<string, any> = {};
    const all = new Promise<void>(resolve => page.on("download", async d => {
        got[d.suggestedFilename()] = JSON.parse(readFileSync(await d.path(), "utf8"));
        if (Object.keys(got).length === files)
            resolve();
    }));
    await page.getByTestId("dialog-ok").click();
    await all;
    page.removeAllListeners("download");
    await expect(page.getByTestId("download-dialog")).toHaveCount(0);
    return got;
}

const ask = async (page: Page, what: { processes: boolean, bindings: boolean, environment: boolean }) => {
    await page.getByTestId("process-downloads").click();
    for (const [name, on] of Object.entries(what))
        await page.getByTestId("download-" + name).setChecked(on);
};

test.describe("with a Colibri environment", () => {
    test.use({environment: {
        name: "bench",
        outPorts: [{id: "io1-ai", type: "number", addressable: true, count: 2, unit: "V"}],
        inPorts: [],
        modules: [{slot: 1, type: "colibri_aiv", serial: "S-1", ports: ["io1-ai"]}],
        carrier: {type: "colibri_8", slots: 7, builtin: [], comm: []},
    }});

    test("each on its own, together, and of the open process", async ({page, engine}) => {
        const other = await engine.client();
        other.send("graph", "addinport", {graph: G, public: "in2", node: "block1", port: "in2"});
        other.send("environment", "bind", {graph: G, port: "in2", env: "io1-ai", index: 1});
        await other.next(m => m.protocol === "environment" && m.command === "bind");
        await loggedIn(page, engine.url);
        await openProcess(page, "Simple Example");
        await expect(page.getByTestId("env-panel")).toBeVisible();

        await ask(page, {processes: false, bindings: false, environment: true});
        expect(await save(page, 1)).toEqual({"bench.json": {carrier: "colibri_8",
            modules: [{slot: 1, type: "colibri_aiv", serial: "S-1"}]}});

        await ask(page, {processes: false, bindings: true, environment: false});
        const bindings = {environment: "bench", bindings: [{port: "in2", env: "io1-ai", index: 1}]};
        expect(await save(page, 1)).toEqual({"Simple Example.bindings.json": bindings});

        await ask(page, {processes: true, bindings: false, environment: false});
        const [[name, file]] = Object.entries(await save(page, 1));
        expect(name).toMatch(/\.backup\.json$/);
        expect(file.processes[0].bindings).toBeUndefined();

        await ask(page, {processes: true, bindings: true, environment: true});
        await page.getByTestId("download-scope").selectOption("open");
        const both = await save(page, 2);
        expect(Object.keys(both).sort()).toEqual(["Simple Example.process.json", "bench.json"]);
        expect(both["Simple Example.process.json"].processes[0].bindings).toEqual(bindings);

        await ask(page, {processes: false, bindings: false, environment: false});
        await expect(page.getByTestId("dialog-ok")).toBeDisabled();
    });
});

test("without an environment only the processes are offered", async ({page, engine}) => {
    await loggedIn(page, engine.url);
    await page.getByTestId("process-downloads").click();
    await expect(page.getByTestId("download-processes")).toBeChecked();
    await expect(page.getByTestId("download-bindings")).toBeDisabled();
    await expect(page.getByTestId("download-environment")).toBeDisabled();
    await expect(page.getByTestId("download-scope")).toHaveCount(0);
});
