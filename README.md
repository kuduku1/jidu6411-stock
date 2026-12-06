# OpenWrt + openUF + Tailscale Firmware Builder for Qualcomm 6411 (JioRouter AX6000 JIDU6J11)

Automated firmware generator that builds the latest OpenWrt snapshot for the **Qualcomm IPQ95xx / QCN6411 / QCN9074 (JioRouter AX6000 JIDU6J11)** router with **openUF (UniFi Access Point emulator)** and **Tailscale VPN** fully integrated into the ROM.

---

## ⚡ What is included in this image

- **Pure Offline openUF Integration**: All openUF daemons, LuCI web portal, Halo theme, and required dependencies (`lua-openssl` with AES-GCM inform support, `wpad-mbedtls` full build with 802.11k/v/r fast roaming, `usteer`, `lldpd`, `tc-tiny`, `nftables`) are baked directly into the image. **No internet connection or manual script execution is required on the router after flashing.**
- **Tailscale Pre-installed**: Both `tailscaled` daemon and `tailscale` CLI utility along with `kmod-tun` and `ca-bundle` are baked into the image.
  - To log in and connect your router to your Tailnet at any time:
    ```sh
    tailscale up
    ```
- **Zero Configuration First-Boot**: The router automatically boots as a high-performance UniFi-adoptable Access Point:
  - Country code set to **US** (`US` regulatory domain with full 160 MHz support).
  - Open default SSIDs are automatically suppressed.
  - Bridge AP mode is enabled (WAN bridged to LAN, DHCP server disabled, takes DHCP from your existing network).
  - Drops dropbear SSH port-forwarding for hardening.
- **Admin Password**: Empty by default (standard OpenWrt behavior). You can set your own password via LuCI or SSH upon first connection.

---

## 📡 Wi-Fi Bandwidth & Wi-Fi 6 Capabilities

### 1. 5 GHz Band (HE160 / 160 MHz) — ✅ Wi-Fi 6 Enabled
* **Status**: Configured for **160 MHz** (`HE160`).
* **Channel Allocation**: Under US regulatory domain, channels 36–48 (5180–5240 MHz) bonded with DFS channels 52–64 (5260–5320 MHz) provide a contiguous 160 MHz wide channel (center frequency 5250 MHz, Channel 50). Channels 100–128 can also be utilized.

### 2. 2.4 GHz Band (HE20 / 20 MHz) — ✅ Wi-Fi 6 (802.11ax) Enabled
* **Is 2.4 GHz Wi-Fi 6?**:
  * **YES.** The Qualcomm ath11k radio hardware supports IEEE 802.11ax (Wi-Fi 6) on the 2.4 GHz band.
  * In OpenWrt, setting `htmode=HE20` explicitly activates **Wi-Fi 6 (802.11ax)** modulation (1024-QAM, OFDMA, BSS Coloring, Target Wake Time) on 2.4 GHz.
* **Why 20 MHz?**:
  * The 2.4 GHz band is strictly locked to **20 MHz** (`HE20`) as requested.
  * 20 MHz avoids overlapping adjacent channels, provides superior range and penetration, and prevents co-channel interference while delivering full Wi-Fi 6 modern protocol benefits.
  * *Note: 160 MHz does not exist on 2.4 GHz because the entire 2.4 GHz band worldwide is only ~83.5 MHz wide.*

---

## 🚀 How to Build on GitHub Actions (3 Clicks)

1. Create a new repository on your GitHub account (e.g. `jidu6j11-openuf`).
2. Upload the contents of this folder (`jidu6j11-openuf-build.zip` or the folder files) to your repository.
3. In GitHub, go to the **Actions** tab.
4. Select **Build Qualcomm JIDU6J11 openUF firmware** on the left.
5. Click **Run workflow**.
6. When completed (takes ~10 minutes), open the workflow run and download the artifact:
   - `openwrt-qualcommbe-ipq95xx-jiorouter_ax6000-jidu6j11-squashfs-sysupgrade.bin`
   - `openwrt-qualcommbe-ipq95xx-jiorouter_ax6000-jidu6j11-initramfs-uImage.itb`
   - `AUDIT.md` (Security & integrity report)
   - `CVE-SCAN.md` (Vulnerability scan report)

---

## 🛡️ Security & Vulnerability Analysis

- **Dropbear**: Built with Dropbear ≥ 2026.94 (fixes CVE-2025-14282 privilege escalation / memory corruption).
- **Crypto Libraries**: `libmbedtls` 3.6.7+ (fixes CVE-2026-50713 and CVE-2026-25832) and OpenSSL 3.5 LTS.
- **Kernel**: Linux 6.18.55+ (qualcommbe upstream).
- **Port Forwarding**: Dropbear local and remote port forwarding explicitly disabled (`LocalPortForward='off'`).
- **No Insecure Open Networks**: Default unencrypted `OpenWrt` Wi-Fi SSIDs are purged prior to radio start.
