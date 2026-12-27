// SPDX-License-Identifier: GPL-2.0-only
// The visitor's own controllers, which only their browser knows.
const KEY = 'hakkas-demo.mine';

export function known() {
    try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
        return Array.isArray(v) ? v.filter(x => /^[\w-]{22}$/.test(x?.id) && Array.isArray(x.modules)) : [];
    } catch {
        return [];
    }
}

function keep(list) {
    try {
        localStorage.setItem(KEY, JSON.stringify(list));
    } catch {
        // The address is still in the browser's history.
    }
}

export const remember = (id, modules) => keep([...known().filter(x => x.id !== id), {id, modules}]);
export const forget = id => keep(known().filter(x => x.id !== id));
