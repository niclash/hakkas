// SPDX-License-Identifier: GPL-2.0-only
import {existsSync} from "node:fs";
import {describe, expect, it} from "vitest";
import {environmentFileName, environmentFileText, hasEnvironmentFile} from "@/components/environment-file";
import type {EnvDescription} from "@/components/protocols/environment";

// 06 §4.16: the environment as a file for the Colibri emulator.

const D: EnvDescription = {
    name: "Colibri at bench", outPorts: [], inPorts: [],
    modules: [
        {slot: 0, type: "carrier", builtin: true, ports: []},
        {slot: 2, type: "colibri_pt1000", name: "Colibri Pt1000", serial: "A-1", ports: ["io2-ai"]},
        {slot: 6, type: "colibri_aqv", ports: []},
        {slot: 7, name: "unknown", ports: []},
        {name: "no slot", ports: []},
    ] as EnvDescription["modules"],
    carrier: {
        type: "colibri_8", slots: 7, builtin: [{slot: 0}],
        comm: [{slot: 1, type: "colibri_ethernet", name: "Colibri Ethernet", ip: {mode: "dhcp", address: "192.0.2.7", prefix: 24}}],
    },
};

describe("the environment file", () => {
    it("has the carrier, the modules in their slots and the communication module", () => {
        expect(JSON.parse(environmentFileText(D))).toEqual({
            carrier: "colibri_8",
            modules: [{slot: 2, type: "colibri_pt1000", serial: "A-1"}, {slot: 6, type: "colibri_aqv"}],
            comm: [{slot: 1, type: "colibri_ethernet", ip: {mode: "dhcp", address: "192.0.2.7", prefix: 24}}],
        });
    });

    it("is named as the emulator names environments", () => {
        expect(environmentFileName(D)).toBe("Colibri_at_bench.json");
        expect(environmentFileName({...D, name: "ahu"})).toBe("ahu.json");
        expect(environmentFileName({...D, name: "..x"})).toBe("x.json");
        expect(environmentFileName({...D, name: ""})).toBe("environment.json");
    });

    it("needs a carrier", () => {
        expect(hasEnvironmentFile(D)).toBe(true);
        expect(hasEnvironmentFile({...D, carrier: undefined})).toBe(false);
        expect(hasEnvironmentFile(undefined)).toBe(false);
    });

    // Where the emulator is built, its own reader takes the file.
    const reader = new URL("../../../emulators/colibri/dist/", import.meta.url);
    it.skipIf(!existsSync(new URL("environment.js", reader)))("is read by the emulator", async () => {
        const {Checker} = await import(/* @vite-ignore */ new URL("check.js", reader).href);
        const {readEnvironment} = await import(/* @vite-ignore */ new URL("environment.js", reader).href);
        const c = new Checker();
        expect(readEnvironment(c, JSON.parse(environmentFileText(D)))).toBeDefined();
        expect(c.errors).toEqual([]);
    });
});
