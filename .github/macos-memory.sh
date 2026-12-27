#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# The engine's end-to-end tests with address and undefined behaviour checks, then the plain
# test_engine many times over; a crash's report is printed.
set -u
fail=0
cmake --preset debug -B build/check -DHAKKAS_SANITIZERS='address;undefined' >/dev/null
cmake --build build/check --target test_engine test_e2e_clients test_loop test_env_link >/dev/null || exit 1
for t in test_engine test_e2e_clients test_loop test_env_link; do
  build/check/tests/$t >build/out.txt 2>&1 || { echo "checked $t failed"; grep -v '^PASS' build/out.txt | head -50; fail=1; }
done
runs=0
for round in $(seq 25); do
  pids=()
  for i in 1 2 3 4; do build/debug/tests/test_engine >"build/out$i.txt" 2>&1 & pids+=($!); done
  for i in 1 2 3 4; do
    wait "${pids[$((i - 1))]}" || { echo "run $round.$i ended with $?"; tail -5 "build/out$i.txt"; fail=1; }
    runs=$((runs + 1))
  done
done
echo "$runs plain runs"
sleep 5
python3 - <<'P'
import glob, json, os
for f in sorted(glob.glob(os.path.expanduser('~/Library/Logs/DiagnosticReports/test_*.ips')))[:3]:
    head, body = open(f).read().split('\n', 1)
    r = json.loads(body)
    print(os.path.basename(f), r.get('exception'), r.get('termination', {}).get('indicator'))
    images = r['usedImages']
    for fr in r['threads'][r['faultingThread']]['frames'][:16]:
        print('  ', images[fr['imageIndex']].get('name'), fr.get('symbol'), fr.get('symbolLocation'),
              fr.get('sourceFile'), fr.get('sourceLine'))
P
exit $fail
