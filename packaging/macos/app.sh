#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# The app: Hakkas Desktop in a Terminal window, where it asks for the first user, shows its
# messages, and is stopped.
exec open -a Terminal "$(dirname "$0")/../Resources/bin/hakkas-desktop"
