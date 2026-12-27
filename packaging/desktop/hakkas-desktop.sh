#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Hakkas Desktop (lib/hakkas-desktop/hakkas-desktop.mjs), with the Node.js of the package.
lib="$(dirname "$(readlink -f "$0")")/../lib/hakkas-desktop"
exec "$lib/node" "$lib/hakkas-desktop.mjs" "$@"
