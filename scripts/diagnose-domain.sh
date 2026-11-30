#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
#  diagnose-domain.sh — periksa kenapa domain panel gagal dibuka (HTTPS)
# ═══════════════════════════════════════════════════════════════════════
#  Script ini READ-ONLY (tidak mengubah apa pun). Ia mengumpulkan seluruh
#  fakta yang menentukan kenapa browser menampilkan:
#    ERR_SSL_PROTOCOL_ERROR / ERR_CONNECTION_REFUSED / 502 ...
#    1. DNS A & AAAA (AAAA salah = penyebab tersembunyi paling sering)
#    2. Siapa yang mendengarkan port 80 / 443 / port panel
#    3. Status Caddy + blok site + hasil `caddy validate`
#    4. Firewall (ufw) untuk 80 & 443
#    5. Handshake TLS lokal & eksternal + /healthz
#    6. Log Caddy terakhir (ACME / sertifikat / handshake)
#    7. Kesimpulan otomatis + langkah perbaikan
#
#  Contoh:
#    bash scripts/diagnose-domain.sh bot.domainkamu.com
#    bash scripts/diagnose-domain.sh bot.domainkamu.com --port 3001
#    bash scripts/diagnose-domain.sh bot.domainkamu.com --caddyfile /etc/caddy/Caddyfile
# ═══════════════════════════════════════════════════════════════════════
set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
ENV_FILE="$ROOT_DIR/.env"
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"
CADDY_BIN="${CADDY_BIN:-caddy}"
PANEL_SIGNATURE="cipisamp-wa-bot"

DOMAIN=""
PORT_ARG=""
ISSUES=()
NOTES=()

bold() { printf '\n\033[1;35m══ %s ══\033[0m\n' "$*"; }
ok() { printf '\033[1;32m  ✦ %s\033[0m\n' "$*"; }
info() { printf '\033[1;36m  • %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m  ⚠ %s\033[0m\n' "$*"; }
bad() { printf '\033[1;31m  ✖ %s\033[0m\n' "$*"; }

usage() {
  cat <<'TXT'
Penggunaan: bash scripts/diagnose-domain.sh <domain> [opsi]

  <domain>            Domain panel yang bermasalah, mis. bot.domainkamu.com
  --port <angka>      Port panel yang diharapkan (default: deteksi otomatis)
  --caddyfile <path>  Lokasi Caddyfile (default: /etc/caddy/Caddyfile)
  -h, --help          Bantuan
TXT
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT_ARG="${2:-}"; shift 2 ;;
    --caddyfile) CADDYFILE="${2:-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    -*) echo "Opsi tidak dikenal: $1" >&2; usage; exit 1 ;;
    *) DOMAIN="$1"; shift ;;
  esac
done
[ -n "$DOMAIN" ] || { usage; exit 1; }

SUDO=""
[ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && SUDO="sudo"

env_get() {
  node -e '
    const fs = require("fs");
    const [file, key] = process.argv.slice(1);
    if (!fs.existsSync(file)) process.exit(0);
    const m = fs.readFileSync(file, "utf8").match(new RegExp("^" + key + "=(.*)$", "m"));
    if (!m) process.exit(0);
    process.stdout.write(m[1].trim().replace(/^["\x27]|["\x27]$/g, ""));
  ' "$ENV_FILE" "$1" 2>/dev/null || true
}

panel_alive() {
  local body
  body="$(curl -s --max-time 2 "http://127.0.0.1:${1}/healthz" 2>/dev/null || true)"
  printf '%s' "$body" | grep -q "$PANEL_SIGNATURE"
}

detect_panel_port() {
  local candidates="" p ss_ports seen=" "
  for key in PANEL_PORT PORT; do p="$(env_get "$key")"; [ -n "$p" ] && candidates="$candidates $p"; done
  candidates="$candidates 3000 3001 3002 8080 8443 4000"
  if command -v ss >/dev/null 2>&1; then
    ss_ports="$($SUDO ss -lntpH 2>/dev/null | grep -iE '\bnode\b' | awk '{print $4}' | grep -oE '[0-9]+$' | sort -u | tr '\n' ' ' || true)"
    candidates="$candidates $ss_ports"
  fi
  for p in $candidates; do
    case "$p" in ''|*[!0-9]*) continue ;; esac
    case "$seen" in *" $p "*) continue ;; esac
    seen="$seen$p "
    panel_alive "$p" && { printf '%s' "$p"; return 0; }
  done
  return 1
}

bold "Diagnosa domain → Cipi Panel"
info "Domain     : $DOMAIN"
info "Caddyfile  : $CADDYFILE"
info "Waktu      : $(date '+%Y-%m-%d %H:%M:%S %Z')"

# ── 1. DNS ─────────────────────────────────────────────────────────────
bold "1. DNS"
PUBLIC_IP="$(curl -fsS --max-time 4 https://api.ipify.org 2>/dev/null || true)"
[ -n "$PUBLIC_IP" ] || PUBLIC_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
LOCAL_V6="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep ':' | head -n1 || true)"

# Catatan: getent ahostsv6 mengembalikan alamat IPv4-mapped (::ffff:1.2.3.4)
# walau domain tidak punya AAAA — entri seperti itu harus dibuang.
clean_aaaa() { tr ' ' '\n' | grep -v '^::ffff:' | grep ':' | tr '\n' ' ' | sed 's/ *$//'; }

if command -v dig >/dev/null 2>&1; then
  A_REC="$(dig +short A "$DOMAIN" 2>/dev/null | tr '\n' ' ' | sed 's/ *$//')"
  AAAA_REC="$(dig +short AAAA "$DOMAIN" 2>/dev/null | tr '\n' ' ' | clean_aaaa)"
else
  A_REC="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ' | sed 's/ *$//')"
  AAAA_REC="$(getent ahostsv6 "$DOMAIN" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ' | clean_aaaa)"
fi
A_REC_LC="$(printf '%s' "$A_REC" | tr 'A-Z' 'a-z')"
AAAA_REC_LC="$(printf '%s' "$AAAA_REC" | tr 'A-Z' 'a-z')"
LOCAL_V6_LC="$(printf '%s' "$LOCAL_V6" | tr 'A-Z' 'a-z')"

info "IP publik VPS : ${PUBLIC_IP:-tidak diketahui}"
info "IPv6 VPS      : ${LOCAL_V6:-tidak ada}"
info "DNS A         : ${A_REC:-KOSONG}"
info "DNS AAAA      : ${AAAA_REC:-kosong}"

if [ -z "$A_REC" ] && [ -z "$AAAA_REC" ]; then
  bad "Domain belum punya record A/AAAA sama sekali."
  ISSUES+=("DNS: belum ada record A untuk $DOMAIN → isi $PUBLIC_IP di dashboard DNS.")
else
  if [ -n "$A_REC" ] && [[ " $A_REC_LC " == *" $(printf '%s' "$PUBLIC_IP" | tr 'A-Z' 'a-z') "* ]]; then
    ok "Record A menunjuk ke IP VPS ini."
  elif [ -n "$A_REC" ]; then
    warn "Record A ($A_REC) BUKAN IP VPS ini ($PUBLIC_IP)."
    NOTES+=("DNS A = $A_REC, IP VPS = $PUBLIC_IP. Kalau ini proxy Cloudflare, pastikan origin-nya benar.")
  fi
  if [ -n "$AAAA_REC" ]; then
    if [ -n "$LOCAL_V6_LC" ] && [[ " $AAAA_REC_LC " == *" $LOCAL_V6_LC "* ]]; then
      ok "Record AAAA menunjuk ke IPv6 VPS ini."
    else
      bad "Record AAAA ada ($AAAA_REC) tapi bukan IPv6 VPS ini (${LOCAL_V6:-tidak ada})."
      ISSUES+=("DNS AAAA menunjuk ke mesin lain — browser modern memilih IPv6 lebih dulu, jadi bisa gagal walau IPv4 benar. Hapus record AAAA untuk $DOMAIN.")
    fi
  fi
fi

# ── 2. Port yang didengarkan ───────────────────────────────────────────
bold "2. Port yang didengarkan (80 / 443 / panel)"
if command -v ss >/dev/null 2>&1; then
  LISTENERS="$($SUDO ss -lntpH 2>/dev/null | grep -E ':(80|443)\b' || true)"
  if [ -n "$LISTENERS" ]; then
    printf '%s\n' "$LISTENERS" | sed 's/^/  │ /'
  else
    bad "Tidak ada proses yang mendengarkan port 80/443."
    ISSUES+=("Tidak ada web server di port 443 → HTTPS pasti gagal. Pastikan Caddy/Nginx jalan.")
  fi
else
  warn "Perintah 'ss' tidak ditemukan, lewati pemeriksaan port."
fi

if [ -n "$PORT_ARG" ]; then
  PANEL_PORT="$PORT_ARG"
  panel_alive "$PANEL_PORT" && ok "Panel membalas di port $PANEL_PORT." || { bad "Tidak ada panel di port $PANEL_PORT."; ISSUES+=("Panel tidak hidup di port $PANEL_PORT → jalankan: bash scripts/enable-panel.sh --port $PANEL_PORT"); }
elif PANEL_PORT="$(detect_panel_port)"; then
  ok "Cipi Panel hidup di port $PANEL_PORT (127.0.0.1:$PANEL_PORT/healthz)."
else
  bad "Cipi Panel tidak menjawab di port mana pun."
  ISSUES+=("Panel belum hidup / port bentrok → jalankan: bash scripts/enable-panel.sh")
  PANEL_PORT=""
fi

# ── 3. Caddy ───────────────────────────────────────────────────────────
bold "3. Caddy & konfigurasi"
if ! command -v "$CADDY_BIN" >/dev/null 2>&1; then
  bad "Caddy tidak terpasang."
  ISSUES+=("Caddy tidak ada. Pasang: sudo apt install -y caddy, lalu jalankan scripts/enable-domain.sh.")
else
  if command -v systemctl >/dev/null 2>&1; then
    CADDY_STATE="$(systemctl is-active caddy 2>/dev/null || true)"
    [ "$CADDY_STATE" = "active" ] && ok "Service caddy: active" || { bad "Service caddy: ${CADDY_STATE:-unknown}"; ISSUES+=("Caddy tidak aktif → sudo systemctl enable --now caddy"); }
  fi

  if [ -f "$CADDYFILE" ]; then
    if $SUDO grep -qiE "^[[:space:]]*(https?://)?${DOMAIN//./\\.}([[:space:]]|:([0-9]+))?\{" "$CADDYFILE" 2>/dev/null; then
      ok "Caddyfile punya blok site untuk $DOMAIN:"
      $SUDO awk -v d="$DOMAIN" '
        tolower($0) ~ tolower(d) "[[:space:]]*(\\{|:)" { f=1 }
        f { print "  │ " $0 }
        f && /^}/ { f=0 }
      ' "$CADDYFILE" | head -12
    else
      bad "Caddyfile TIDAK punya blok site untuk $DOMAIN."
      ISSUES+=("Caddy tidak punya site untuk $DOMAIN → ini penyebab ERR_SSL_PROTOCOL_ERROR. Jalankan: bash scripts/enable-domain.sh $DOMAIN")
    fi

    if $SUDO "$CADDY_BIN" validate --config "$CADDYFILE" --adapter caddyfile >/tmp/cipi-diag-caddy.log 2>&1; then
      ok "Caddyfile valid."
    else
      bad "Caddyfile TIDAK valid:"
      sed 's/^/  │ /' /tmp/cipi-diag-caddy.log | head -10
      ISSUES+=("Caddyfile tidak valid → Caddy menolak konfigurasi. Perbaiki error di atas.")
    fi

    if $SUDO grep -qE 'auto_https[[:space:]]+off' "$CADDYFILE" 2>/dev/null; then
      bad "Ada 'auto_https off' di Caddyfile → Caddy tidak mengurus sertifikat HTTPS."
      ISSUES+=("Hapus baris 'auto_https off' di Caddyfile agar sertifikat otomatis terbit.")
    fi
    if $SUDO grep -qE '^\s*http://' "$CADDYFILE" 2>/dev/null; then
      info "Ada site berawalan 'http://' (tanpa HTTPS) di Caddyfile — pastikan blok $DOMAIN tidak seperti itu."
    fi
  else
    bad "Caddyfile tidak ditemukan di $CADDYFILE"
    ISSUES+=("Caddyfile tidak ada di $CADDYFILE — Caddy jalan dengan konfigurasi kosong?")
  fi
fi

# ── 4. Firewall ────────────────────────────────────────────────────────
bold "4. Firewall (ufw) untuk 80 & 443"
if command -v ufw >/dev/null 2>&1; then
  UFW_STATUS="$($SUDO ufw status 2>/dev/null || true)"
  if printf '%s' "$UFW_STATUS" | grep -qi "Status: active"; then
    for p in 80 443; do
      if printf '%s' "$UFW_STATUS" | grep -qE "(^|[^0-9])${p}(/tcp)?([^0-9]|$).*(ALLOW)"; then
        ok "Port $p diizinkan ufw."
      else
        bad "Port $p TIDAK terlihat diizinkan ufw."
        ISSUES+=("ufw memblokir port $p → sudo ufw allow $p/tcp")
      fi
    done
  else
    info "ufw tidak aktif — firewall OS tidak menghalangi."
  fi
else
  info "ufw tidak terpasang."
fi

# ── 5. Tes TLS ─────────────────────────────────────────────────────────
bold "5. Tes handshake & /healthz"
TLS_OUT="$(curl -sSv --max-time 12 "https://${DOMAIN}/healthz" 2>&1 || true)"
TLS_CODE="$(printf '%s' "$TLS_OUT" | grep -oE 'HTTP/[0-9.]+ [0-9]{3}' | tail -n1 | awk '{print $2}')"
TLS_ERR="$(printf '%s' "$TLS_OUT" | grep -iE 'SSL|TLS|certificate|handshake|error' | grep -v '^\*' | head -4)"

if [ -n "$TLS_CODE" ]; then
  ok "HTTPS ${DOMAIN}/healthz → kode ${TLS_CODE}"
  case "$TLS_CODE" in
    200) printf '%s' "$TLS_OUT" | grep -q "$PANEL_SIGNATURE" && ok "Balasan benar dari Cipi Panel." || warn "200 tetapi bukan balasan Cipi Panel (mungkin service lain di port itu)." ;;
    502|503|504) ISSUES+=("Reverse proxy hidup tapi upstream (panel) tidak menjawab → panel mati / port salah.") ;;
    421) ISSUES+=("421 Misdirected Request: sertifikat/site Caddy tidak cocok dengan nama $DOMAIN.") ;;
  esac
else
  bad "Tidak ada balasan HTTP dari https://${DOMAIN}"
  [ -n "$TLS_ERR" ] && printf '%s\n' "$TLS_ERR" | sed 's/^/  │ /'
  ISSUES+=("Handshake TLS gagal dari server ini sendiri → sertifikat belum terbit / site belum ada di Caddy (bukan masalah browser).")
fi

if [ -n "$PANEL_PORT" ]; then
  LOCAL_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 4 "http://127.0.0.1:${PANEL_PORT}/healthz" 2>/dev/null || true)"
  info "Panel lokal 127.0.0.1:${PANEL_PORT}/healthz → ${LOCAL_CODE:-gagal}"
fi

# ── 6. Log Caddy ───────────────────────────────────────────────────────
bold "6. Log Caddy terakhir (filter error/ACME/sertifikat)"
if command -v journalctl >/dev/null 2>&1; then
  LOGS="$($SUDO journalctl -u caddy -n 200 --no-pager 2>/dev/null | grep -iE 'error|acme|certificate|handshake|obtain|challenge|timeout|refused' | tail -12 || true)"
  if [ -n "$LOGS" ]; then
    printf '%s\n' "$LOGS" | sed 's/^/  │ /'
    case "$LOGS" in
      *"could not get certificate"*|*"no certificate"*|*"obtain"*|*"acme"*|*"ACME"*)
        ISSUES+=("Caddy gagal menerbitkan sertifikat (lihat log di atas). Biasanya port 80 diblokir atau DNS belum mengarah ke VPS.") ;;
    esac
  else
    info "Tidak ada baris error pada 200 log terakhir."
  fi
else
  info "journalctl tidak tersedia."
fi

# ── 7. Kesimpulan ──────────────────────────────────────────────────────
bold "Kesimpulan"
if [ "${#ISSUES[@]}" -eq 0 ]; then
  ok "Sisi server tidak menunjukkan masalah."
  echo "  Kalau browser masih menolak, masalahnya di perangkat/jaringan klien:"
  echo "    • Coba dari HP dengan data seluler (bukan WiFi) — sering kali DNS/antivirus lokal."
  echo "    • Bersihkan cache TLS: buka chrome://net-internals/#dns lalu 'Clear host cache'."
  echo "    • Coba mode Incognito / browser lain."
  echo "    • Pastikan jam perangkat benar (sertifikat bisa dianggap tidak valid)."
else
  i=1
  for issue in "${ISSUES[@]}"; do
    bad "$i. $issue"
    i=$((i+1))
  done
fi
if [ "${#NOTES[@]}" -gt 0 ]; then
  echo
  info "Catatan tambahan:"
  for n in "${NOTES[@]}"; do echo "    - $n"; done
fi

cat <<TXT

Kirim seluruh output ini ke chat bila butuh bantuan lanjutan.
Script read-only — tidak ada konfigurasi yang diubah.
TXT
