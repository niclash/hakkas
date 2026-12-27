#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Builds the Hakkas Desktop installer for Windows (packaging/README.md), in Git Bash or MSYS2:
#
#   packaging/windows/build.sh          build/packages/hakkas-desktop-<version>-x86_64.exe
#
# Needs CMake, Ninja, Node.js 24, Inno Setup 6, and MinGW-w64's gcc for UCRT in the PATH.
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD" system=win
. packaging/parts.sh

stage="$build/root"
cmake -S . -B "$build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER=gcc -DCMAKE_EXE_LINKER_FLAGS=-s \
	-DHAKKAS_BUILD_TESTS=OFF -DHAKKAS_PACKAGE=ON -DHAKKAS_DESKTOP=ON \
	-DHAKKAS_DESKTOP_PARTS="$(cygpath -m "$parts")" -DHAKKAS_DESKTOP_VERSION="$version"
cmake --build "$build"

# Only Windows' own libraries, or it would not start elsewhere.
if objdump -p "$build/hakkas.exe" | grep "DLL Name" |
	grep -viE 'api-ms-win-|KERNEL32|WS2_32|bcrypt|ADVAPI32|USER32|ntdll|ucrtbase'; then
	echo "hakkas.exe needs the libraries above" >&2
	exit 1
fi

rm -rf "$stage" "$out"/hakkas-desktop*.exe
cmake --install "$build" --prefix "$stage" >/dev/null
iscc="$(command -v ISCC || echo "/c/Program Files (x86)/Inno Setup 6/ISCC.exe")"
MSYS2_ARG_CONV_EXCL='*' "$iscc" /Qp "/DVersion=$version" "/DNumbers=${version%%~*}.$(git rev-list --count HEAD)" \
	"/DStage=$(cygpath -w "$stage")" "/DOut=$(cygpath -w "$out")" "$(cygpath -w packaging/windows/hakkas-desktop.iss)"
ls -l "$out"
