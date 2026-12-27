// SPDX-License-Identifier: GPL-2.0-only
// Copyright CurrentMakers

// A part's label as printed on the carrier: the part `io3` is IO3.
export function partLabel(id: string): string {
    return id.replace(/^io(?=\d)/, 'IO');
}
