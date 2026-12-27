// SPDX-License-Identifier: GPL-2.0-only
// Saves a text as a file on the user's computer.
export function saveFile(text: string, name: string) {
    const url = URL.createObjectURL(new Blob([text], {type: "application/json"}));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
}
