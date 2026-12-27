#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# The Colibri emulator alone, with the Node.js of the package.
lib="$(dirname "$(readlink -f "$0")")/../lib/hakkas-desktop"
exec "$lib/node" "$lib/emulators/colibri/dist/main.js" "$@"
