#!/usr/bin/env bash
# Clone OpenWrt, merge the JIDU6411 device PR, import Ali's/Sahil's patches
# (scanned), set up feeds, files, .config and the build label.
# Env: VARIANT (stock|Adguardhome|Adblock-Fast), VERSION (e.g. 1.0.0),
#      BUILD_DATE (DDMMYY), OPENWRT_REPO, OPENWRT_BRANCH, PR_NUMBER, TARGET, SUBTARGET
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export ROOT
cd "$ROOT"

OPENWRT_REPO="${OPENWRT_REPO:-https://github.com/openwrt/openwrt.git}"
OPENWRT_BRANCH="${OPENWRT_BRANCH:-main}"
PR_NUMBER="${PR_NUMBER:-26498}"
TARGET="${TARGET:-qualcommbe}"
SUBTARGET="${SUBTARGET:-ipq95xx}"
VARIANT="${VARIANT:?}"
VERSION="${VERSION:?}"
BUILD_DATE="${BUILD_DATE:-$(TZ=Asia/Kolkata date +%d%m%y)}"
LABEL="cv${VERSION}-${VARIANT}-${BUILD_DATE}"

case "$VARIANT" in
  stock|Adguardhome|Adblock-Fast) ;;
  *) echo "::error::VARIANT must be stock, Adguardhome or Adblock-Fast (got '$VARIANT')"; exit 1 ;;
esac

git config --global user.name "ci"
git config --global user.email "ci@localhost"
shopt -s nullglob

echo "::group::Clone OpenWrt and merge PR $PR_NUMBER"
rm -rf openwrt
git clone -q --branch "$OPENWRT_BRANCH" "$OPENWRT_REPO" openwrt
cd openwrt
git fetch -q origin "pull/$PR_NUMBER/head"
git merge -q --no-edit FETCH_HEAD
git rev-parse HEAD > "$ROOT/base-sha"
{
  echo "Label:    $LABEL"
  echo "OpenWrt:  $(git rev-parse origin/$OPENWRT_BRANCH)"
  echo "PR:       #$PR_NUMBER $(git rev-parse FETCH_HEAD)"
} > "$ROOT/build-info.txt"
echo "::endgroup::"

# Off by default since cv1.0.1: cv1.0.0 with Ali's 55 changes froze on the
# router, while Antigravity's ROM on plain OpenWrt works. Turn on only to test.
if [ "${IMPORT_PATCHES:-false}" = "true" ]; then
  echo "::group::Import patches (Ali, Sahil, local) with scan"
  REPORT="$ROOT/imports-report.txt" bash "$ROOT/scripts/import-patches.sh"
  echo "::endgroup::"
else
  echo "No extra patches: plain OpenWrt + PR $PR_NUMBER" > "$ROOT/imports-report.txt"
fi

# Wi-Fi essentials, always applied (taken from Antigravity's working ROM).
# cv1.0.1 lacked them and Wi-Fi did not come up.
echo "::group::Wi-Fi essentials (q6_region, BDFs, ath11k 957/958/959)"
dtsi="target/linux/qualcommbe/dts/ipq9554-jiorouter-ax6000-jidu6j11.dtsi"
[ -f "$dtsi" ] || { echo "::error::$dtsi not found"; exit 1; }
if ! grep -q '&q6_region' "$dtsi"; then
  printf '\n&q6_region {\n\tstatus = "okay";\n};\n' >> "$dtsi"
fi
mkdir -p package/firmware/ipq-wifi/src package/kernel/mac80211/patches/ath11k
cp -v "$ROOT"/bdf/* package/firmware/ipq-wifi/src/
cp -v "$ROOT"/patches/wifi/*.patch package/kernel/mac80211/patches/ath11k/
echo "Wi-Fi: q6_region on, BDFs + ath11k 957/958/959 from patches/wifi (Sahil 13-14 Dec)" >> "$ROOT/imports-report.txt"
echo "::endgroup::"

mkdir -p "$ROOT/cache/dl" "$ROOT/cache/ccache"
ln -sfn "$ROOT/cache/dl" dl
ln -sfn "$ROOT/cache/ccache" .ccache
echo "max_size = 3.0G" > "$ROOT/cache/ccache/ccache.conf"

echo "::group::Feeds"
cp feeds.conf.default feeds.conf
echo "src-git diskman https://github.com/lisaac/luci-app-diskman.git" >> feeds.conf
./scripts/feeds update -a
./scripts/feeds install -a
echo "::endgroup::"

echo "::group::Files (common + $VARIANT)"
rm -rf files
cp -r "$ROOT/files" files
if [ -d "$ROOT/variants/$VARIANT/files" ]; then
  cp -r "$ROOT/variants/$VARIANT/files/." files/
fi
chmod 755 files/etc/uci-defaults/* files/etc/hotplug.d/*/* files/etc/init.d/* files/usr/sbin/* 2>/dev/null || true
echo "::endgroup::"

echo "::group::Config ($LABEL)"
pkg_lines() {
  awk '
    /^[[:space:]]*(#|$)/ { next }
    {
      p = $1
      if (substr(p, 1, 1) == "-") print "# CONFIG_PACKAGE_" substr(p, 2) " is not set"
      else                        print "CONFIG_PACKAGE_" p "=y"
    }
  ' "$1"
}
{
  cat "$ROOT/config/base.diffconfig"
  pkg_lines "$ROOT/config/packages.txt"
  pkg_lines "$ROOT/config/variants/$VARIANT.txt"
  cat <<EOF
CONFIG_CCACHE=y
CONFIG_VERSIONOPT=y
CONFIG_VERSION_DIST="OpenWrt"
CONFIG_VERSION_NUMBER="$LABEL"
CONFIG_VERSION_REPO="https://downloads.openwrt.org/snapshots"
EOF
} > .config
make defconfig > /dev/null

n=$(grep -cE "^CONFIG_TARGET_DEVICE_${TARGET}_${SUBTARGET}_DEVICE_.*=y" .config || true)
[ "$n" -eq 1 ] || { echo "::error::expected 1 device profile, found $n"; exit 1; }
missing=0
while read -r p; do
  grep -q "^CONFIG_PACKAGE_$p=y" .config || { echo "::error::package $p is not in the final config"; missing=1; }
done < <(cat "$ROOT/config/packages.txt" "$ROOT/config/variants/$VARIANT.txt" | awk '/^[[:space:]]*(#|$)/{next} substr($1,1,1)!="-"{print $1}')
[ "$missing" -eq 0 ] || exit 1
echo "$LABEL" > "$ROOT/label"
echo "::endgroup::"
