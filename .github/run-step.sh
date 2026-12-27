#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Runs a workflow step's script. A failure's last lines become an annotation, which can be read
# without logging in to GitHub.
set -o pipefail
log="$RUNNER_TEMP/step.log"
bash -eo pipefail "$1" 2>&1 | tee "$log" && exit 0
grep -v '^::' "$log" | tail -60 | awk 'BEGIN {printf "::error::"} {gsub(/%/, "%25"); printf "%s%%0A", $0} END {print ""}'
exit 1
