#!/usr/bin/env bash
# Run in the OpenWrt tree after tools/toolchain are built. Unpacks and patches
# the kernel and the Wi-Fi packages; when an imported patch does not apply,
# removes it, notes it in the report and tries again.
# Only patches added by import-patches.sh (changed since $BASE_SHA, or
# untracked) are removed. If an OpenWrt patch fails, the imported patch that
# clashes with it is removed instead; with no such patch the build stops.
set -uo pipefail

ROOT="${ROOT:?}"
REPORT="${REPORT:-$ROOT/imports-report.txt}"
BASE_SHA="$(cat "$ROOT/base-sha")"
log() { echo "$*" | tee -a "$REPORT"; }

removable() { # path relative to the tree
	# literal: some imported file names contain a real "*"
	git --literal-pathspecs diff --name-only "$BASE_SHA" -- "$1" | grep -q . && return 0
	git --literal-pathspecs ls-files --others --exclude-standard -- "$1" | grep -q .
}

patch_files() { # files a patch changes
	sed -n 's#^+++ [^/]*/\([^[:space:]]*\).*#\1#p' "$1" | sort -u
}

culprit() { # failing patch -> imported patch to drop, or nothing
	local failing="$1" dir name files p last=""
	dir=$(dirname "$failing"); name=$(basename "$failing")
	files=$(patch_files "$failing")
	while IFS= read -r p; do
		[ "$(basename "$p")" = "$name" ] && break
		removable "$p" || continue
		patch_files "$p" | grep -qxF -f <(echo "$files") && last="$p"
	done < <(find "$dir" -maxdepth 1 -type f -name '*.patch' | LC_ALL=C sort)
	echo "$last"
}

log "== Patch test"
for t in target/linux package/kernel/mac80211 package/network/services/hostapd package/network/utils/iwinfo; do
	for try in $(seq 1 25); do
		if make "$t/clean" "$t/prepare" V=s > /tmp/prep.log 2>&1; then
			log "OK    $t patches apply"
			continue 2
		fi
		bad=$(grep -oE 'Please fix [^!]+' /tmp/prep.log | tail -n1 | sed 's/^Please fix //')
		[ -n "$bad" ] || bad=$(grep -oE "Patch [^ ]+\.patch does not apply" /tmp/prep.log | tail -n1 | awk '{print $2}')
		if [ -z "$bad" ]; then
			tail -n 60 /tmp/prep.log
			echo "::error::$t failed to prepare for a reason other than a patch"
			exit 1
		fi
		rel=$(realpath --relative-to="$PWD" "$bad" 2>/dev/null || echo "$bad")
		if [ -f "$rel" ] && removable "$rel"; then
			rm -f "$rel"
			log "SKIP (does not apply) $rel"
			continue
		fi
		# An OpenWrt patch failed: an imported patch applied before it most
		# likely already made the same change. Drop the last imported patch in
		# the same folder that sorts before it and touches the same files.
		clash=$(culprit "$rel")
		if [ -n "$clash" ]; then
			rm -f "$clash"
			log "SKIP (clashes with OpenWrt's $(basename "$rel")) $clash"
			continue
		fi
		tail -n 60 /tmp/prep.log
		echo "::error::OpenWrt patch $rel no longer applies and no imported patch clashes with it"
		exit 1
	done
	echo "::error::$t: too many failing patches"
	exit 1
done
exit 0
