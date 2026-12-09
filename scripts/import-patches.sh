#!/usr/bin/env bash
# Pull the latest patches from Ali's branch and Sahil's repo into the OpenWrt
# tree (current directory), scanning each one first.
#   - Ali:   every commit of AliLostInTheDark/openwrt jiorouter-jidu6j11-mod,
#            cherry-picked one by one, except device support (PR 26498 has it),
#            the PPE hardware-offload engine (owner: leave out) and MediaTek.
#   - Sahil: patches/ath11k/*.patch and bdf/* from SahilB69/jidu6j11-openwrt.
#   - Ours:  patches/local/** (same name wins over Ali/Sahil).
# A commit or file that conflicts or fails the scan is skipped and listed.
# Report: $REPORT (default ../imports-report.txt).
set -uo pipefail

ROOT="${ROOT:?}"
REPORT="${REPORT:-$ROOT/imports-report.txt}"
ALI_REPO="${ALI_REPO:-https://github.com/AliLostInTheDark/openwrt.git}"
ALI_BRANCH="${ALI_BRANCH:-jiorouter-jidu6j11-mod}"
SAHIL_REPO="${SAHIL_REPO:-https://github.com/SahilB69/jidu6j11-openwrt.git}"

: > "$REPORT"
BASE_SHA_IMPORT=$(git rev-parse HEAD)
log() { echo "$*" | tee -a "$REPORT"; }

# Paths an imported change may touch.
ALLOWED='^(package/kernel/mac80211/|package/network/services/hostapd/|package/network/config/(wifi-scripts|netifd)/|package/network/utils/iwinfo/|package/firmware/ipq-wifi/|package/boot/uboot-tools/|target/linux/qualcommbe/|target/linux/generic/backport-[0-9.]+/)'
# Added lines that have no business in a Wi-Fi/driver patch.
BAD_CODE='(curl |wget |(^|[^a-z])nc -[el]|/dev/tcp/|base64 -d|authorized_keys|/etc/shadow|/etc/passwd|dropbear|uclient-fetch|telnetd|eval ")'
# Subjects of Ali commits to leave out.
SKIP_SUBJECT='(add support for JioRouter|ipq-wifi: add JioRouter|^mediatek:|offload|switchdev|FDB|BPDU|L3 flow engine|virtual port|PPE driver|PPE offload|PPE VP|tunnel flow|seam for tunnel)'
# PPE offload files, removed again if a mixed commit brought them in.
PPE_FILES='target/linux/qualcommbe/patches-6.18/050*.patch target/linux/qualcommbe/patches-6.18/051*.patch target/linux/qualcommbe/patches-6.18/052[0-2]-*.patch target/linux/qualcommbe/patches-6.18/0524-*.patch package/kernel/mac80211/patches/ath11k/972-*ppe*'

scan_diff() { # reads a unified diff on stdin; prints the reason if bad
	awk -v allowed="$ALLOWED" -v bad="$BAD_CODE" '
		/^diff --git / { f = $3; sub(/^a\//, "", f); if (f !~ allowed) { print "path not allowed: " f; exit 1 } next }
		/^Binary files / { if ($0 !~ /board-jiorouter_ax6000-[a-z0-9]+\.(ipq9574|qcn9074)/) { print "binary file: " $0; exit 1 } next }
		/^\+[^+]/ { if ($0 ~ bad) { print "suspicious line: " substr($0, 1, 120); exit 1 } }
	'
}

log "== Ali: $ALI_REPO $ALI_BRANCH"
if git fetch -q "$ALI_REPO" "$ALI_BRANCH"; then
	ali=$(git rev-parse FETCH_HEAD)
	base=$(git merge-base HEAD "$ali")
	log "   branch head $ali, base $base"
	for c in $(git rev-list --reverse --no-merges "$base..$ali"); do
		subj=$(git log -1 --format=%s "$c")
		short=${c:0:8}
		if echo "$subj" | grep -qiE "$SKIP_SUBJECT"; then
			log "SKIP (excluded)  $short $subj"; continue
		fi
		if ! git cherry-pick --no-commit "$c" >/dev/null 2>&1; then
			git cherry-pick --abort >/dev/null 2>&1 || git reset -q --hard HEAD
			log "SKIP (conflict)  $short $subj"; continue
		fi
		why=$(git diff --cached | scan_diff)
		if [ -n "$why" ]; then
			git reset -q --hard HEAD
			log "SKIP (scan: $why)  $short $subj"; continue
		fi
		if git diff --cached --quiet; then
			git reset -q --hard HEAD
			log "SKIP (already in) $short $subj"; continue
		fi
		git commit -q -C "$c" --no-verify
		log "ADD   $short $subj"
	done
	# Some of Ali's patch files are literally named like "516-*.patch". OpenWrt's
	# patch script expands such a name as a wildcard and applies every matching
	# patch (OpenWrt's own 516-... too), so it gets applied twice and fails.
	# Rename them: "516-*.patch" -> "516-ali.patch".
	while IFS= read -r f; do
		d=$(dirname "$f"); b=$(basename "$f")
		n="${b//[\*\?\[]/ali}"; k=1
		while [ -e "$d/$n" ]; do n="${b//[\*\?\[]/ali$k}"; k=$((k + 1)); done
		git --literal-pathspecs mv -- "$f" "$d/$n" && log "RENAME $f -> $n"
	done < <(git diff --name-only --diff-filter=A "$BASE_SHA_IMPORT" HEAD | grep -E '[][*?]' || true)
	git diff --cached --quiet || git commit -q -m "rename wildcard patch names" --no-verify

	# shellcheck disable=SC2086
	for f in $PPE_FILES; do [ -e "$f" ] && git rm -q "$f" && log "REMOVE (PPE)  $f"; done
	git diff --cached --quiet || git commit -q -m "drop PPE offload patches" --no-verify
else
	log "WARN  could not fetch Ali's branch; continuing without it"
fi

log "== Sahil: $SAHIL_REPO"
tmp=$(mktemp -d)
if git clone -q --depth 1 "$SAHIL_REPO" "$tmp/sahil"; then
	log "   head $(git -C "$tmp/sahil" rev-parse HEAD)"
	for p in "$tmp"/sahil/patches/ath11k/*.patch; do
		[ -f "$p" ] || continue
		n=$(basename "$p")
		dst=package/kernel/mac80211/patches/ath11k/$n
		if [ -f "$dst" ] && cmp -s "$p" "$dst"; then log "SKIP (already in) sahil $n"; continue; fi
		why=$(printf 'diff --git a/%s b/%s\n' "$dst" "$dst"; sed -n '/^+[^+]/p' "$p")
		why=$(echo "$why" | scan_diff)
		if [ -n "$why" ]; then log "SKIP (scan: $why) sahil $n"; continue; fi
		cp "$p" "$dst"; log "ADD   sahil $n"
	done
	mkdir -p package/firmware/ipq-wifi/src
	for b in "$tmp"/sahil/bdf/*; do
		[ -f "$b" ] || continue
		n=$(basename "$b")
		case "$n" in
		board-jiorouter_ax6000-*.ipq9574|board-jiorouter_ax6000-*.qcn9074)
			cp "$b" package/firmware/ipq-wifi/src/; log "ADD   sahil bdf $n" ;;
		*) log "SKIP (scan: unexpected bdf name) sahil $n" ;;
		esac
	done
else
	log "WARN  could not clone Sahil's repo; continuing without it"
fi
rm -rf "$tmp"

log "== Local patches (override)"
if [ -d "$ROOT/patches/local" ]; then
	while IFS= read -r p; do
		rel=${p#"$ROOT/patches/local/"}
		case "$rel" in
		ath11k/*) dst=package/kernel/mac80211/patches/$rel ;;
		hostapd/*) dst=package/network/services/hostapd/patches/${rel#hostapd/} ;;
		qualcommbe/*) dst=target/linux/qualcommbe/patches-6.18/${rel#qualcommbe/} ;;
		*) log "SKIP (unknown dir) local $rel"; continue ;;
		esac
		mkdir -p "$(dirname "$dst")"; cp "$p" "$dst"; log "ADD   local $rel"
	done < <(find "$ROOT/patches/local" -type f -name '*.patch' | sort)
fi
exit 0
