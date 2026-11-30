#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
#  enable-domain.sh — pasang domain/subdomain HTTPS untuk Cipi Panel (Caddy)
# ═══════════════════════════════════════════════════════════════════════
#  Kenapa perlu: Cipi Panel hanya mendengarkan HTTP di port lokal (mis. 3000).
#  Bila DNS subdomain sudah menunjuk ke VPS tetapi Caddy TIDAK punya blok
#  `site` untuk nama itu, browser akan gagal handshake TLS:
#    ERR_SSL_PROTOCOL_ERROR / "sent an invalid response"
#  Script ini menambahkan blok reverse_proxy untuk domain tersebut, memvalidasi
#  Caddyfile, reload Caddy, lalu memverifikasi HTTPS-nya.
#
#  Apa yang dilakukan script ini:
#   1. Menemukan port Cipi Panel yang benar-benar hidup (cek /healthz)
#   2. Backup Caddyfile sebelum diubah
#   3. Tambah blok `domain { reverse_proxy 127.0.0.1:PORT }` (idempoten)
#   4. `caddy validate` — bila gagal, Caddyfile otomatis dipulihkan
#   5. Reload Caddy lalu tes https://domain + /healthz
#
#  Contoh:
#    bash scripts/enable-domain.sh bot.domainkamu.com
#    bash scripts/enable-domain.sh bot.domainkamu.com --port 8080
#    bash scripts/enable-domain.sh bot.domainkamu.com --dry-run
#    bash scripts/enable-domain.sh bot.domainkamu.com --no-reload
# ═══════════════════════════════════════════════════════════════════════
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
ENV_FILE="$ROOT_DIR/.env"
CADDY_BIN="${CADDY_BIN:-caddy}"
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"
PANEL_SIGNATURE="cipisamp-wa-bot"

DOMAIN=""
PORT_ARG=""
DO_RELOAD=1
DRY_RUN=0

bold() { printf '\033[1;35m%s\033[0m\n' "$*"; }
ok() { printf '\033[1;32m✦ %s\033[0m\n' "$*"; }
info() { printf '\033[1;36m• %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m⚠ %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }
dim() { printf '\033[2m  %s\033[0m\n' "$*"; }

usage() {
  cat <<'TXT'
Penggunaan: bash scripts/enable-domain.sh <domain> [opsi]

  <domain>            Domain/subdomain panel, mis. bot.domainkamu.com
  --port <angka>      Paksa port panel (default: deteksi otomatis)
  --caddyfile <path>  Lokasi Caddyfile (default: /etc/caddy/Caddyfile)
  --no-reload         Tulis blok saja, jangan reload Caddy
  --dry-run           Tampilkan blok yang akan ditulis, tanpa mengubah file
  -h, --help          Tampilkan bantuan ini

Contoh:
  bash scripts/enable-domain.sh bot.domainkamu.com
  bash scripts/enable-domain.sh bot.domainkamu.com --dry-run
TXT
}

# ── Argumen ────────────────────────────────────────────────────────────
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT_ARG="${2:-}"; shift 2 ;;
    --caddyfile) CADDYFILE="${2:-}"; shift 2 ;;
    --no-reload) DO_RELOAD=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    -*) die "Opsi tidak dikenal: $1 (pakai --help)" ;;
    *)
      if [ -z "$DOMAIN" ]; then DOMAIN="$1"; shift; else die "Argumen berlebih: $1"; fi
      ;;
  esac
done

[ -n "$DOMAIN" ] || { usage; exit 1; }

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || die "Jalankan sebagai root atau pasang sudo."
  SUDO="sudo"
fi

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

bold "Cipi Panel — pasang domain HTTPS"
info "Domain  : $DOMAIN"
info "Caddyfile: $CADDYFILE"

# ── 1. Validasi bentuk domain ──────────────────────────────────────────
if ! printf '%s' "$DOMAIN" | grep -qE '^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)+$'; then
  die "Domain tidak valid: '$DOMAIN' (contoh benar: bot.domainkamu.com, tanpa https:// dan tanpa garis miring)"
fi

# ── 2. Caddy tersedia? ─────────────────────────────────────────────────
if ! command -v "$CADDY_BIN" >/dev/null 2>&1; then
  warn "Caddy tidak ditemukan di PATH."
  cat <<TXT

Tanpa Caddy, pakai salah satu ini:
  • Cloudflare Tunnel (tanpa buka port):
      cloudflared tunnel route dns <nama-tunnel> $DOMAIN
      # lalu di dashboard: Public Hostname -> service HTTP://localhost:<port-panel>
  • Nginx + certbot:
      sudo apt install -y nginx certbot python3-certbot-nginx
      # tambahkan blok server untuk $DOMAIN lalu:
      sudo certbot --nginx -d $DOMAIN
TXT
  exit 1
fi

# ── 3. Deteksi port panel ──────────────────────────────────────────────
panel_alive() {
  local port="$1"
  local body
  body="$(curl -s --max-time 2 "http://127.0.0.1:${port}/healthz" 2>/dev/null || true)"
  printf '%s' "$body" | grep -q "$PANEL_SIGNATURE"
}

detect_panel_port() {
  local candidates="" p
  for key in PANEL_PORT PORT; do
    p="$(env_get "$key")"
    [ -n "$p" ] && candidates="$candidates $p"
  done
  candidates="$candidates 3000 3001 8080 8443 4000 5000 9000"

  # Port yang benar-benar didengarkan proses node (PM2)
  if command -v ss >/dev/null 2>&1; then
    local ss_ports
    ss_ports="$($SUDO ss -lntpH 2>/dev/null | grep -iE '\bnode\b' | awk '{print $4}' | grep -oE '[0-9]+$' | sort -u | tr '\n' ' ' || true)"
    candidates="$candidates $ss_ports"
  fi

  local seen=" "
  for p in $candidates; do
    case "$p" in ''|*[!0-9]*) continue ;; esac
    case "$seen" in *" $p "*) continue ;; esac
    seen="$seen$p "
    if panel_alive "$p"; then
      printf '%s' "$p"
      return 0
    fi
  done
  return 1
}

PANEL_PORT=""
if [ -n "$PORT_ARG" ]; then
  case "$PORT_ARG" in *[!0-9]*) die "--port harus angka." ;; esac
  panel_alive "$PORT_ARG" || die "Tidak ada Cipi Panel yang membalas di http://127.0.0.1:${PORT_ARG}/healthz. Pastikan panel hidup: pm2 ls && bash scripts/enable-panel.sh --port ${PORT_ARG}"
  PANEL_PORT="$PORT_ARG"
  ok "Panel terdeteksi di port ${PANEL_PORT} (dipaksa lewat --port)"
else
  if PANEL_PORT="$(detect_panel_port)"; then
    ok "Panel terdeteksi hidup di port ${PANEL_PORT}"
  else
    warn "Cipi Panel tidak menjawab di port mana pun (/healthz)."
    dim "Port 3000 bisa saja dipakai proses lain (mis. Docker) — panel lalu gagal bind."
    dim "Perbaiki dulu dengan port lain, lalu ulangi perintah ini:"
    dim "  bash scripts/enable-panel.sh --port 3001"
    dim "  bash scripts/enable-domain.sh $DOMAIN"
    die "Panel belum siap, blok Caddy tidak ditulis."
  fi
fi

# ── 4. Cek DNS (informatif) ────────────────────────────────────────────
if command -v dig >/dev/null 2>&1; then
  DNS_IP="$(dig +short "$DOMAIN" A | tail -n1 || true)"
  LOCAL_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  if [ -z "$DNS_IP" ]; then
    warn "DNS untuk $DOMAIN belum ada. Setelah record A/CNAME dibuat, jalankan ulang script ini."
  else
    info "DNS $DOMAIN -> $DNS_IP (IP VPS ini: ${LOCAL_IP:-tidak diketahui})"
  fi
fi

# ── 5. Caddyfile: backup + tulis blok ──────────────────────────────────
[ -f "$CADDYFILE" ] || die "Caddyfile tidak ditemukan: $CADDYFILE (pakai --caddyfile <path>)"

BLOCK_START="# >>> cipi-panel:${DOMAIN} (dibuat oleh scripts/enable-domain.sh) >>>"
BLOCK_END="# <<< cipi-panel:${DOMAIN} <<<"
BLOCK="$BLOCK_START
$DOMAIN {
	encode zstd gzip
	reverse_proxy 127.0.0.1:${PANEL_PORT}
}
$BLOCK_END"

if $SUDO grep -qF "cipi-panel:${DOMAIN}" "$CADDYFILE" 2>/dev/null; then
  ok "Blok untuk $DOMAIN sudah ada di $CADDYFILE — tidak dobel."
elif $SUDO grep -qiE "^[[:space:]]*(https?://)?${DOMAIN//./\\.}([[:space:]]|:([0-9]+))?\{" "$CADDYFILE" 2>/dev/null; then
  ok "Caddyfile sudah punya blok manual untuk $DOMAIN — dibiarkan apa adanya."
else
  if [ "$DRY_RUN" -eq 1 ]; then
    bold "── Blok yang akan ditambahkan ──"
    printf '%s\n' "$BLOCK"
    bold "── (dry-run: file tidak diubah) ──"
  else
    BACKUP="${CADDYFILE}.bak-domain-$(date +%Y%m%d-%H%M%S)-$$"
    $SUDO cp "$CADDYFILE" "$BACKUP"
    ok "Backup Caddyfile: $BACKUP"

    printf '\n%s\n' "$BLOCK" | $SUDO tee -a "$CADDYFILE" >/dev/null

    if ! $SUDO "$CADDY_BIN" validate --config "$CADDYFILE" --adapter caddyfile >/tmp/cipi-caddy-validate.log 2>&1; then
      $SUDO cp "$BACKUP" "$CADDYFILE"
      cat /tmp/cipi-caddy-validate.log >&2 || true
      die "Caddyfile tidak valid — perubahan sudah dipulihkan dari backup."
    fi
    ok "Caddyfile valid."
    dim "reverse_proxy 127.0.0.1:${PANEL_PORT} (WebSocket terminal PTY ikut didukung otomatis)"
  fi
fi

# ── 6. Reload + verifikasi ─────────────────────────────────────────────
if [ "$DRY_RUN" -eq 1 ]; then
  info "dry-run: Caddy tidak di-reload."
  exit 0
fi

if [ "$DO_RELOAD" -eq 1 ]; then
  if $SUDO "$CADDY_BIN" reload --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1; then
    ok "Caddy di-reload (tanpa downtime)."
  elif command -v systemctl >/dev/null 2>&1 && $SUDO systemctl reload caddy >/dev/null 2>&1; then
    ok "Caddy di-reload lewat systemd."
  else
    warn "Gagal reload Caddy. Coba manual: sudo systemctl reload caddy"
  fi
else
  warn "--no-reload: sertifikat baru terbit setelah Caddy di-reload."
fi

info "Menunggu Caddy menerbitkan sertifikat & membalas HTTPS (maks 20 detik)..."
HTTPS_OK=0
for _ in $(seq 1 10); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "https://${DOMAIN}/healthz" 2>/dev/null || true)"
  if [ "$CODE" = "200" ]; then HTTPS_OK=1; break; fi
  sleep 2
done

if [ "$HTTPS_OK" -eq 1 ]; then
  ok "https://${DOMAIN}/healthz -> 200 — dashboard siap dipakai."
  info "Buka: https://${DOMAIN}"
else
  warn "HTTPS belum membalas 200 di /healthz (kode: ${CODE:-tidak ada})."
  dim "Pastikan port 80 & 443 terbuka: sudo ufw allow 80/tcp && sudo ufw allow 443/tcp"
  dim "Pastikan DNS $DOMAIN sudah menunjuk ke IP VPS ini (record A), lalu ulangi script."
  dim "Cek log: sudo journalctl -u caddy -n 40 --no-pager"
fi

cat <<TXT

Langkah keamanan setelah domain hidup:
  • Kalau tadi sempat membuka port panel langsung, tutup lagi:
      sudo ufw delete allow ${PANEL_PORT}/tcp
  • Aktifkan 2FA di panel: menu Security -> Two-Factor Authentication
  • Panel hanya perlu diakses lewat HTTPS; port ${PANEL_PORT} cukup untuk localhost.
TXT
