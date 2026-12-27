#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Puts the packages in directory $1 on the release page "Alpha" in place of those there, and moves
# its tag to this commit. The page keeps its address. Run by .github/workflows/packages.yml.
set -euo pipefail
export GH_REPO="$GITHUB_REPOSITORY"
cd "$1"
for f in *; do      # GitHub would change a ~ in a name
	[ "$f" = "${f//\~/-}" ] || mv "$f" "${f//\~/-}"
done
one() { ls $1 | { read -r f && ! read -r _ && echo "$f"; }; }      # exactly one, or stop
deb="$(one '*_amd64.deb')" deb_arm="$(one '*_arm64.deb')"
rpm="$(one '*.x86_64.rpm')" rpm_arm="$(one '*.aarch64.rpm')"
mac="$(one '*-arm64.pkg')" mac_intel="$(one '*-x86_64.pkg')" win="$(one '*.exe')"
sha256sum -- *.deb *.rpm *.pkg *.exe >SHA256SUMS.txt

at="https://github.com/$GH_REPO"
get() { echo "[$1]($at/releases/download/alpha/$1)"; }
cat >../notes.md <<N
**Hakkas Desktop**: the Hakkas engine, its editor and the Colibri emulator in one package, to write
and try programs without a controller. This is an alpha: the newest build where the tests passed on
every system. It changes often, and things may still break.

| System | Download |
|---|---|
| Windows 10 or later | $(get "$win") |
| Mac with Apple silicon (M1 or later), macOS 13.5 or later | $(get "$mac") |
| Mac with an Intel processor, macOS 13.5 or later | $(get "$mac_intel") |
| Debian 12, Ubuntu 22.04 or later | $(get "$deb") |
| the same on arm64 | $(get "$deb_arm") |
| Fedora, RHEL 9 or later | $(get "$rpm") |
| the same on arm64 | $(get "$rpm_arm") |

The installers are not signed yet, so the system warns the first time:
- **Windows**: *More info* → *Run anyway*.
- **Mac**: open it once, then *System Settings* → *Privacy & Security* → *Open Anyway*.

Then start *Hakkas Desktop* from the menu. The first time, it asks for the name and password you will
log in with, and it opens a thermostat example in the browser.

Did something not work? Please [tell us]($at/issues/new), with your system and what you saw.

Built $(date -u +'%Y-%m-%d %H:%M') UTC from [\`${GITHUB_SHA:0:7}\`]($at/tree/$GITHUB_SHA), which is its source (GPL-2.0-only).
N

title="Hakkas Desktop, alpha"
if gh release view alpha >/dev/null 2>&1; then
	old="$(gh release view alpha --json assets --jq '.assets[].name')"
	gh api -X PATCH "repos/$GH_REPO/git/refs/tags/alpha" -f sha="$GITHUB_SHA" -F force=true >/dev/null
	gh release upload alpha --clobber -- *
	gh release edit alpha --prerelease --title "$title" --notes-file ../notes.md
	while read -r name; do
		[ -z "$name" ] || [ -e "$name" ] || gh release delete-asset alpha "$name" --yes
	done <<<"$old"
else
	gh release create alpha --prerelease --target "$GITHUB_SHA" --title "$title" --notes-file ../notes.md -- *
fi
gh release view alpha --json url,assets --jq '.url, .assets[].name'
