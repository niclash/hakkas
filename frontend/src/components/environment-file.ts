// SPDX-License-Identifier: GPL-2.0-only
// The environment as a file for the Colibri emulator (06 §4.16; the emulator's spec §5): the
// carrier, the module in each slot and the communication modules, from the engine's description
// (02 §3.7). The emulator's own *Copy from device…* makes the same from a device it can reach.
// Kept free of Vue so that it can be unit tested.

import type {EnvComm, EnvDescription} from "@/components/protocols/environment";

// Whether the emulator can have it: a Colibri carrier.
export function hasEnvironmentFile(d: EnvDescription | undefined): boolean {
    return d?.carrier?.type !== undefined;
}

// The emulator names an environment after its file: letters, digits, ".", "_" and "-", at most 64.
export function environmentFileName(d: EnvDescription): string {
    return (d.name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "").substring(0, 64) || "environment") + ".json";
}

export function environmentFileText(d: EnvDescription): string {
    const builtin = new Set(d.carrier?.builtin.map(b => b.slot));
    const modules = d.modules
        .filter(m => m.slot !== undefined && m.type !== undefined && !m.builtin && !builtin.has(m.slot))
        .map(m => ({slot: m.slot, type: m.type, ...(m.serial ? {serial: m.serial} : {})}));
    const comm = (d.carrier?.comm ?? []).filter(c => c.type !== undefined).map(commOf);
    return JSON.stringify({carrier: d.carrier?.type, modules, ...(comm.length > 0 ? {comm} : {})}, null, 2) + "\n";
}

function commOf(c: EnvComm) {
    const {slot, type, ip, wifi, rs485, lorawan} = c;
    return {slot, type, ip, wifi, rs485, lorawan};   // absent ones are left out by JSON
}
