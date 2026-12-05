#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
#  deploy-vps.sh — pasang CipiSMP Bot di VPS Ubuntu yang masih baru
# ═══════════════════════════════════════════════════════════════════════
#  Sekali jalan, script ini:
#    1. cek OS (Ubuntu 22/24), RAM, disk, dan akses sudo
#    2. pasang paket dasar (git, curl, build tools, ufw, dnsutils)
#    3. pasang Node.js 22 LTS bila belum ada / masih < 20
#    4. pasang PM2 global
#    5. clone repo (atau fast-forward bila folder sudah ada)
#    6. siapkan .env: owner, TZ, panel, password & secret acak, chmod 600
#    7. jalankan install.sh (folder + yt-dlp + npm install)
#    8. nyalakan bot di PM2 + pm2 save + pm2 startup (auto-start saat reboot)
#    9. aktifkan panel (enable-panel.sh) lalu domain HTTPS Caddy
#       (enable-domain.sh) — Caddy dipasang otomatis bila belum ada
#   10. buka firewall 22/80/443 (ufw), health check, doctor, ringkasan
#
#  Pemakaian:
#    bash scripts/deploy-vps.sh                          # domain default
#    bash scripts/deploy-vps.sh --domain bot.domainkamu.com
#    bash scripts/deploy-vps.sh --owner 6285194139174 --yes
#    bash scripts/deploy-vps.sh --no-domain              # akses IP:3000 saja
#    bash scripts/deploy-vps.sh --dry-run                # lihat rencana saja
#    bash scripts/deploy-vps.sh --dir /root/bot --branch main
#
#  Opsi:
#    --domain <d>      domain panel (default: bot.cipismp.my.id)
#    --no-domain       lewati Caddy + HTTPS
#    --dir <path>      folder instalasi (default: ~/BotCipiSMP-whatsapp)
#    --branch <b>      cabang git (default: main)
#    --owner <nomor>   OWNER_NUMBERS (boleh lebih dari satu, pisah koma)
#    --phone <nomor>   set PAIRING_NUMBER (kode 8 digit otomatis di log)
#    --port <angka>    port panel (default 3000)
#    --password <pw>   password panel (default dibuat otomatis)
#    --no-firewall     jangan sentuh ufw
#    --yes             non-interaktif (pakai nilai default untuk pertanyaan)
#    --dry-run         tampilkan langkah tanpa mengubah sistem
#    -h, --help        bantuan ini
# ═══════════════════════════════════════════════════════════════════════
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/iyudhistira484-maker/BotCipiSMP-whatsapp.git}"
DOMAIN="bot.cipismp.my.id"
DO_DOMAIN=1
APP_DIR_ARG=""
BRANCH="main"
OWNER_ARG=""
PHONE_ARG=""
PORT_ARG="3000"
PASS_ARG=""
DO_FIREWALL=1
ASSUME_YES=0
DRY_RUN=0

C_RESET=$'\033[0m'; C_B=$'\033[1;35m'; C_OK=$'\033[1;32m'; C_INF=$'\033[1;36m'
C_WARN=$'\033[1;33m'; C_ERR=$'\033[1;31m'; C_DIM=$'\033[2m'

bold() { printf '%s%s%s\n' "$C_B" "$*" "$C_RESET"; }
ok()   { printf '%s✦ %s%s\n' "$C_OK" "$*" "$C_RESET"; }
info() { printf '%s• %s%s\n' "$C_INF" "$*" "$C_RESET"; }
warn() { printf '%s⚠ %s%s\n' "$C_WARN" "$*" "$C_RESET"; }
die()  { printf '%s✖ %s%s\n' "$C_ERR" "$*" "$C_RESET" >&2; exit 1; }
dim()  { printf '%s  %s%s\n' "$C_DIM" "$*" "$C_RESET"; }

usage() { sed -n '2,38p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0; }

while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --no-domain) DO_DOMAIN=0; shift ;;
    --dir) APP_DIR_ARG="${2:-}"; shift 2 ;;
    --branch) BRANCH="${2:-}"; shift 2 ;;
    --owner) OWNER_ARG="${2:-}"; shift 2 ;;
    --phone) PHONE_ARG="${2:-}"; shift 2 ;;
    --port) PORT_ARG="${2:-}"; shift 2 ;;
    --password) PASS_ARG="${2:-}"; shift 2 ;;
    --no-firewall) DO_FIREWALL=0; shift ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage ;;
    *) die "Opsi tidak dikenal: $1 (pakai --help)" ;;
  esac
done

# ── Helper: jalankan perintah yang mengubah sistem ─────────────────────
run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    dim "(dry-run) $*"
    return 0
  fi
  "$@"
}

# ── Helper: akses root ─────────────────────────────────────────────────
SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || die "Butuh root atau sudo untuk memasang paket sistem."
  SUDO="sudo"
fi
as_root() { if [ -n "$SUDO" ]; then $SUDO "$@"; else "$@"; fi; }

TARGET_USER="${SUDO_USER:-$(id -un)}"
TARGET_HOME="$(getent passwd "$TARGET_USER" 2>/dev/null | cut -d: -f6 || true)"
[ -n "$TARGET_HOME" ] || TARGET_HOME="$HOME"
APP_DIR="${APP_DIR_ARG:-$TARGET_HOME/BotCipiSMP-whatsapp}"

bold "CipiSMP Bot — deploy VPS baru"
info "Folder   : $APP_DIR"
info "Cabang   : $BRANCH"
info "Domain   : $([ "$DO_DOMAIN" -eq 1 ] && echo "$DOMAIN" || echo '(tanpa domain, IP:port)')"
info "Pengguna : $TARGET_USER"
if [ "$DRY_RUN" -eq 1 ]; then warn "MODE DRY-RUN: tidak ada perubahan pada sistem."; fi
echo "╰────────────"

# ── 1. Preflight ───────────────────────────────────────────────────────
bold "1/10 Preflight"
if   [ -f /etc/os-release ]; then . /etc/os-release; else die "/etc/os-release tidak ada — OS tidak dikenali."; fi
case "${ID:-}:${VERSION_ID:-}" in
  ubuntu:22.04|ubuntu:24.04|ubuntu:24.10|debian:12) ok "OS: ${PRETTY_NAME:-$ID $VERSION_ID}" ;;
  *) warn "OS ${PRETTY_NAME:-$ID $VERSION_ID} belum diuji khusus; langkah Debian/Ubuntu tetap dicoba." ;;
esac
command -v systemctl >/dev/null 2>&1 || warn "systemd tidak terdeteksi — auto-start saat reboot mungkin tidak jalan."

MEM_MB="$(awk '/MemTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"
[ "$MEM_MB" -ge 900 ] && ok "RAM ${MEM_MB} MB" || warn "RAM hanya ${MEM_MB} MB — disarankan minimal 1 GB (sharp/ffmpeg butuh ruang)."
DISK_FREE_MB="$(df -Pm "$TARGET_HOME" 2>/dev/null | awk 'NR==2 {print $4}' || echo 0)"
[ "${DISK_FREE_MB:-0}" -ge 2500 ] && ok "Disk kosong ${DISK_FREE_MB} MB" || warn "Disk kosong hanya ${DISK_FREE_MB} MB — minimal ~2,5 GB untuk node_modules + cache."

if [ "$ASSUME_YES" -eq 0 ] && [ -t 0 ]; then
  printf '%sLanjut pasang di VPS ini? [y/N] %s' "$C_INF" "$C_RESET"
  read -r JAWAB || true
  case "${JAWAB:-}" in y|Y|ya|YA) ;; *) die "Dibatalkan oleh pengguna." ;; esac
fi

# ── 2. Paket dasar ─────────────────────────────────────────────────────
bold "2/10 Paket dasar"
BASE_PKGS="git curl ca-certificates build-essential python3 unzip jq dnsutils ufw gnupg apt-transport-https"
MISSING=""
for p in $BASE_PKGS; do
  if ! dpkg -s "$p" >/dev/null 2>&1; then MISSING="$MISSING $p"; fi
done
if [ -n "$MISSING" ]; then
  info "Memasang:$MISSING"
  run as_root env DEBIAN_FRONTEND=noninteractive apt-get update -qq
  # shellcheck disable=SC2086
  run as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $MISSING
else
  ok "Semua paket dasar sudah ada."
fi

# ── 3. Node.js ─────────────────────────────────────────────────────────
bold "3/10 Node.js"
NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
fi
if [ "$NODE_MAJOR" -ge 20 ]; then
  ok "Node.js $(node -v) sudah memenuhi (>= 20)."
else
  info "Memasang Node.js 22 LTS dari NodeSource..."
  if [ "$DRY_RUN" -eq 1 ]; then
    dim "(dry-run) curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs"
  else
    curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh \
      || die "Gagal mengunduh installer NodeSource (cek koneksi internet VPS)."
    as_root bash /tmp/nodesource_setup.sh >/dev/null
    as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs
    rm -f /tmp/nodesource_setup.sh
    NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
    [ "$NODE_MAJOR" -ge 20 ] || die "Node.js masih < 20 setelah pemasangan."
    ok "Node.js $(node -v) terpasang."
  fi
fi

# ── 4. PM2 ─────────────────────────────────────────────────────────────
bold "4/10 PM2"
if command -v pm2 >/dev/null 2>&1; then
  ok "PM2 $(pm2 -v 2>/dev/null || echo '?') sudah ada."
else
  info "Memasang PM2 global..."
  run as_root npm install -g pm2 --no-audit --no-fund
  command -v pm2 >/dev/null 2>&1 || [ "$DRY_RUN" -eq 1 ] || die "PM2 gagal dipasang."
fi

# ── 5. Repo ────────────────────────────────────────────────────────────
bold "5/10 Kode bot"
if [ -d "$APP_DIR/.git" ]; then
  if [ -n "$(git -C "$APP_DIR" status --porcelain 2>/dev/null || true)" ]; then
    warn "Ada perubahan lokal di $APP_DIR — update kode dilewati (rapikan dulu, atau pakai scripts/update-vps.sh --stash)."
    run git -C "$APP_DIR" status --short || true
  else
    info "Folder sudah ada — menarik update ($BRANCH)..."
    run git -C "$APP_DIR" fetch --all --prune
    run git -C "$APP_DIR" checkout "$BRANCH"
    run git -C "$APP_DIR" pull --ff-only
    ok "Repo siap di $(git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null || echo '?')."
  fi
elif [ -e "$APP_DIR" ]; then
  die "$APP_DIR sudah ada tapi bukan repo git. Pindahkan/rename dulu, atau pakai --dir <folder lain>."
else
  info "Clone $REPO_URL ..."
  run mkdir -p "$(dirname "$APP_DIR")"
  run git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
[ "$DRY_RUN" -eq 1 ] || [ -f "$APP_DIR/package.json" ] || die "package.json tidak ditemukan di $APP_DIR."
if [ "$(id -u)" -eq 0 ] && [ "$TARGET_USER" != "root" ]; then
  run chown -R "$TARGET_USER":"$TARGET_USER" "$APP_DIR"
fi
cd "$APP_DIR" 2>/dev/null || [ "$DRY_RUN" -eq 1 ] || die "Tidak bisa masuk ke $APP_DIR."

# ── Generator acak tanpa bergantung pada Node.js ───────────────────────
# Node baru dipasang di langkah 3; di VPS benar-benar baru perintah `node`
# belum ada, dan dulu ini membuat dry-run gagal ("node: command not found").
rand_hex() { # rand_hex BYTES
  local n="${1:-16}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$n"
  else
    od -An -tx1 -N "$n" /dev/urandom | tr -d ' \n'
  fi
}

rand_url() { # rand_url BYTES -> base64url tanpa padding (aman untuk .env)
  local n="${1:-12}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 "$n" | tr '+/' '-_' | tr -d '=\n'
  else
    od -An -tx1 -N "$n" /dev/urandom | tr -d ' \n'
  fi
}

# ── 6. .env ────────────────────────────────────────────────────────────
bold "6/10 Konfigurasi .env"
ENV_FILE="$APP_DIR/.env"
env_get() {
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1 | sed -e 's/^["'\'']//' -e 's/["'\'']$//'
}
env_set() { # env_set KEY VALUE [KEY VALUE ...]
  if [ "$DRY_RUN" -eq 1 ]; then
    local shown="" i=1
    while [ "$i" -le "$#" ]; do
      local k="${!i}"
      local v="$(eval "printf '%s' \"\${$((i + 1))}\"")"
      case "$k" in
        *PASSWORD*|*SECRET*|*KEY*|*TOKEN*) v="(disembunyikan)" ;;
      esac
      shown="$shown $k=$v"
      i=$((i + 2))
    done
    dim "(dry-run) set .env:$shown"
    return 0
  fi
  if ! command -v node >/dev/null 2>&1; then
    # Fallback tanpa Node.js (mis. langkah 6 dijalankan sebelum Node terpasang).
    local i=1 key value existing
    while [ "$i" -le "$#" ]; do
      key="${!i}"
      value="$(eval "printf '%s' \"\${$((i + 1))}\"")"
      existing="$(sed -n "s/^${key}=//p" "$ENV_FILE" 2>/dev/null | tail -n1)"
      if [ -n "$existing" ] || sed -n "s/^\(${key}\)=.*/\1/p" "$ENV_FILE" 2>/dev/null | grep -qx "$key"; then
        sed -i "s|^${key}=.*|${key}=${value}|" "$ENV_FILE"
      else
        printf '%s=%s\n' "$key" "$value" >>"$ENV_FILE"
      fi
      i=$((i + 2))
    done
    return 0
  fi
  node - "$ENV_FILE" "$@" <<'NODE'
const fs = require('fs');
const [file, ...pairs] = process.argv.slice(2);
let content = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
for (let i = 0; i < pairs.length; i += 2) {
  const key = pairs[i];
  const value = pairs[i + 1];
  const re = new RegExp('^' + key + '=.*$', 'm');
  if (re.test(content)) content = content.replace(re, `${key}=${value}`);
  else content += `${content.endsWith('\n') || content === '' ? '' : '\n'}${key}=${value}\n`;
}
fs.writeFileSync(file, content, { mode: 0o600 });
NODE
}

if [ -f "$ENV_FILE" ]; then
  ok ".env sudah ada — nilai yang kosong saja yang diisi."
else
  [ -f "$APP_DIR/.env.example" ] || die ".env.example tidak ada di repo."
  run cp "$APP_DIR/.env.example" "$ENV_FILE"
  if [ "$DRY_RUN" -eq 1 ]; then
    dim "(dry-run) .env akan dibuat dari .env.example"
  else
    ok ".env dibuat dari .env.example."
  fi
fi

# Owner: argumen > interaktif > nilai .env.example (contoh)
CURRENT_OWNER="$(env_get OWNER_NUMBERS)"
if [ -n "$OWNER_ARG" ]; then
  OWNER_NUMBERS="$OWNER_ARG"
elif [ -n "$CURRENT_OWNER" ] && [ "$CURRENT_OWNER" != "6281234567890" ]; then
  OWNER_NUMBERS="$CURRENT_OWNER"
elif [ "$ASSUME_YES" -eq 0 ] && [ -t 0 ]; then
  printf '%sNomor WhatsApp owner (mis. 6285194139174): %s' "$C_INF" "$C_RESET"
  read -r OWNER_NUMBERS || true
else
  OWNER_NUMBERS=""
fi
[ -n "${OWNER_NUMBERS:-}" ] || warn "OWNER_NUMBERS kosong — isi manual di .env supaya command owner bisa dipakai."

PANEL_PASSWORD="$(env_get PANEL_PASSWORD)"
if [ -z "$PANEL_PASSWORD" ]; then
  PANEL_PASSWORD="$PASS_ARG"
  if [ -z "$PANEL_PASSWORD" ]; then
    if [ "$DRY_RUN" -eq 1 ]; then
      PANEL_PASSWORD="akan-dibuat-acak"
    else
      PANEL_PASSWORD="$(rand_url 12)"
    fi
  fi
fi

ENV_PAIRS=(
  TZ "Asia/Jakarta"
  PAIRING_COUNTRY_CODE "62"
  PANEL_ENABLED "true"
  PANEL_HOST "0.0.0.0"
  PANEL_PORT "$PORT_ARG"
  PANEL_USERNAME "admin"
  PANEL_SANDBOX_PREVIEW "false"
)
CURRENT_PAIRING="$(env_get PAIRING_NUMBER)"
if [ -n "${OWNER_NUMBERS:-}" ]; then ENV_PAIRS+=(OWNER_NUMBERS "$OWNER_NUMBERS"); fi
if [ -n "$PHONE_ARG" ]; then
  ENV_PAIRS+=(PAIRING_NUMBER "$PHONE_ARG")
elif [ -z "$CURRENT_PAIRING" ] || [ "$CURRENT_PAIRING" = "6281234567890" ]; then
  # Placeholder .env.example akan membuat bot minta kode ke nomor contoh dan
  # mematikan QR otomatis — kosongkan supaya pairing lewat panel berjalan normal.
  ENV_PAIRS+=(PAIRING_NUMBER "")
fi
env_set "${ENV_PAIRS[@]}"
# Password/secret hanya ditulis bila belum ada (jangan menimpa yang sudah dipakai).
if [ -z "$(env_get PANEL_PASSWORD)" ]; then env_set PANEL_PASSWORD "$PANEL_PASSWORD"; fi
if [ -z "$(env_get PANEL_SESSION_SECRET)" ]; then
  if [ "$DRY_RUN" -eq 1 ]; then
    env_set PANEL_SESSION_SECRET "(akan dibuat acak)"
  else
    env_set PANEL_SESSION_SECRET "$(rand_hex 32)"
  fi
fi
run chmod 600 "$ENV_FILE"
if [ "$DRY_RUN" -eq 0 ]; then ok "Konfigurasi dasar tersimpan di .env (chmod 600)."; fi
if [ -n "$PHONE_ARG" ]; then
  warn "PAIRING_NUMBER diisi: bot akan minta kode 8 digit otomatis dan QR tidak dipakai. Kosongkan bila mau scan QR."
fi

# ── 7. Dependensi ──────────────────────────────────────────────────────
bold "7/10 Dependensi (npm)"
if [ "$DRY_RUN" -eq 1 ]; then
  dim "(dry-run) bash install.sh"
else
  bash "$APP_DIR/install.sh"
fi

# ── 8. PM2 jalankan bot ────────────────────────────────────────────────
bold "8/10 Jalankan bot (PM2)"
if [ "$DRY_RUN" -eq 1 ]; then
  dim "(dry-run) pm2 start ecosystem.config.js && pm2 save && pm2 startup systemd"
else
  if pm2 describe cipismp-wa-bot >/dev/null 2>&1; then
    pm2 restart cipismp-wa-bot --update-env >/dev/null 2>&1 || true
    ok "Proses PM2 lama direstart."
  else
    pm2 start "$APP_DIR/ecosystem.config.js" >/dev/null
    ok "Bot dijalankan lewat PM2."
  fi
  pm2 save >/dev/null 2>&1 || warn "pm2 save gagal (bisa diulang manual)."
  if pm2 startup systemd -u "$TARGET_USER" --hp "$TARGET_HOME" >/tmp/cipi-pm2-startup.log 2>&1; then
    ok "Auto-start saat reboot aktif (pm2 startup)."
  else
    warn "pm2 startup gagal otomatis. Jalankan manual:"
    dim "$(tail -n1 /tmp/cipi-pm2-startup.log 2>/dev/null || echo "pm2 startup")"
  fi
fi

# ── 9. Panel + domain ──────────────────────────────────────────────────
bold "9/10 Panel & HTTPS"
if [ "$DRY_RUN" -eq 1 ]; then
  dim "(dry-run) bash scripts/enable-panel.sh --port $PORT_ARG --user admin"
else
  PANEL_ARGS=(--port "$PORT_ARG" --user admin)
  if [ -n "$PASS_ARG" ]; then PANEL_ARGS+=(--password "$PASS_ARG"); fi
  bash "$APP_DIR/scripts/enable-panel.sh" "${PANEL_ARGS[@]}" \
    || warn "enable-panel.sh melaporkan masalah — cek log PM2."
fi

HTTPS_OK=0
if [ "$DO_DOMAIN" -eq 1 ]; then
  if ! command -v caddy >/dev/null 2>&1; then
    info "Memasang Caddy (HTTPS otomatis)..."
    if [ "$DRY_RUN" -eq 1 ]; then
      dim "(dry-run) pasang repo Caddy + apt install caddy"
    else
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
        | as_root gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
        | as_root tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
      as_root env DEBIAN_FRONTEND=noninteractive apt-get update -qq
      as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq caddy
      command -v caddy >/dev/null 2>&1 || die "Caddy gagal dipasang."
      ok "Caddy $(caddy version 2>/dev/null | head -n1) terpasang."
    fi
  else
    ok "Caddy sudah tersedia."
  fi

  # Caddyfile bawaan ("Hello, world!") akan menabrak domain kita — kosongkan.
  if [ "$DRY_RUN" -eq 0 ] && [ -f /etc/caddy/Caddyfile ] && grep -q 'Hello, world!' /etc/caddy/Caddyfile; then
    as_root tee /etc/caddy/Caddyfile >/dev/null <<'CADDY'
# Dikelola oleh scripts/deploy-vps.sh + scripts/enable-domain.sh
# Blok domain Cipi Panel ditulis otomatis di bawah baris ini.
CADDY
    as_root systemctl reload caddy >/dev/null 2>&1 || true
    info "Caddyfile bawaan dibersihkan."
  fi

  DNS_IP="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}' || true)"
  LOCAL_IP="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
  if [ -z "$DNS_IP" ]; then
    warn "DNS $DOMAIN belum menunjuk ke mana pun. Buat record A -> $LOCAL_IP lalu jalankan ulang:"
    dim "bash scripts/enable-domain.sh $DOMAIN"
  elif [ "$DNS_IP" != "$LOCAL_IP" ]; then
    warn "DNS $DOMAIN -> $DNS_IP, sedangkan IP VPS ini $LOCAL_IP. Ganti record A dulu (Caddy akan gagal terbitkan sertifikat)."
  else
    ok "DNS $DOMAIN sudah menunjuk ke VPS ini ($DNS_IP)."
  fi

  if [ "$DRY_RUN" -eq 1 ]; then
    dim "(dry-run) bash scripts/enable-domain.sh $DOMAIN"
  else
    bash "$APP_DIR/scripts/enable-domain.sh" "$DOMAIN" || true
    # Sertifikat kadang baru siap beberapa detik setelah reload — verifikasi sendiri
    # supaya ringkasan tidak pernah mengklaim HTTPS aktif padahal belum.
    for _try in 1 2 3 4 5 6; do
      if curl -fsS --max-time 5 "https://$DOMAIN/healthz" 2>/dev/null | grep -q cipisamp-wa-bot; then
        HTTPS_OK=1; break
      fi
      sleep 5
    done
    if [ "$HTTPS_OK" -eq 1 ]; then
      ok "HTTPS $DOMAIN aktif (sertifikat terbit, panel membalas)."
    else
      warn "HTTPS $DOMAIN belum aktif — DNS/port 80-443 belum siap. Panel masih bisa diakses lewat SSH tunnel (lihat ringkasan)."
    fi
  fi
fi

# ── 10. Firewall & verifikasi ──────────────────────────────────────────
bold "10/10 Firewall & verifikasi"
if [ "$DO_FIREWALL" -eq 1 ] && command -v ufw >/dev/null 2>&1; then
  if [ "$DRY_RUN" -eq 1 ]; then
    dim "(dry-run) ufw allow 22/80/443 + enable"
  else
    as_root ufw allow 22/tcp >/dev/null 2>&1 || true
    as_root ufw allow 80/tcp >/dev/null 2>&1 || true
    as_root ufw allow 443/tcp >/dev/null 2>&1 || true
    if [ "$DO_DOMAIN" -eq 0 ]; then
      # Tanpa domain, panel hanya bisa dijangkau lewat IP:port -> port harus dibuka.
      as_root ufw allow "$PORT_ARG"/tcp >/dev/null 2>&1 || true
    fi
    as_root ufw --force enable >/dev/null 2>&1 || warn "ufw gagal diaktifkan (lanjut tanpa firewall)."
    if [ "$DO_DOMAIN" -eq 0 ]; then
      ok "Firewall: 22, 80, 443, $PORT_ARG terbuka."
    else
      ok "Firewall: 22, 80, 443 terbuka."
    fi
  fi
else
  dim "Firewall dilewati."
fi

PANEL_OK=0
if [ "$DRY_RUN" -eq 0 ]; then
  for _ in $(seq 1 20); do
    if curl -fsS --max-time 3 "http://127.0.0.1:${PORT_ARG}/healthz" 2>/dev/null | grep -q cipisamp-wa-bot; then
      PANEL_OK=1; break
    fi
    sleep 1
  done
fi

PUBLIC_IP="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
FINAL_PASS="$(env_get PANEL_PASSWORD)"
NOTES="$APP_DIR/.deploy-notes.txt"
if [ "$DRY_RUN" -eq 0 ]; then
  {
    echo "# CipiSMP Bot — catatan deploy ($(date '+%Y-%m-%d %H:%M %Z'))"
    echo "Folder   : $APP_DIR"
    if [ "$HTTPS_OK" -eq 1 ]; then
      echo "Domain   : https://$DOMAIN (aktif)"
    elif [ "$DO_DOMAIN" -eq 1 ]; then
      echo "Domain   : https://$DOMAIN (BELUM aktif — perbaiki record A, lalu: bash scripts/enable-domain.sh $DOMAIN)"
    else
      echo "Panel    : http://${PUBLIC_IP:-<IP>}:$PORT_ARG"
    fi
    if [ "$HTTPS_OK" -eq 1 ]; then
      echo "Panel IP : http://${PUBLIC_IP:-<IP>}:$PORT_ARG (tertutup firewall, pakai domain)"
    else
      echo "Panel IP : http://${PUBLIC_IP:-<IP>}:$PORT_ARG (hanya via SSH tunnel: ssh -L $PORT_ARG:127.0.0.1:$PORT_ARG root@${PUBLIC_IP:-<IP>})"
    fi
    echo "Username : admin"
    echo "Password : ${FINAL_PASS:-lihat .env}"
    echo "PM2      : pm2 logs cipismp-wa-bot --lines 60 --nostream"
    echo "Update   : bash scripts/update-vps.sh"
  } >"$NOTES" 2>/dev/null || true
  chmod 600 "$NOTES" 2>/dev/null || true
fi

echo
bold "══════ ʀɪɴɢᴋᴀsᴀɴ ══════"
if [ "$PANEL_OK" -eq 1 ]; then ok "Panel membalas health check."; else warn "Panel belum membalas — cek: pm2 logs cipismp-wa-bot --lines 60 --nostream"; fi
if [ "$HTTPS_OK" -eq 1 ]; then
  info "Panel : https://$DOMAIN"
elif [ "$DO_DOMAIN" -eq 1 ] && [ "$DRY_RUN" -eq 0 ]; then
  warn "Panel : https://$DOMAIN belum siap (DNS/sertifikat)."
  echo "  Akses sementara lewat SSH tunnel dari laptop:"
  echo "    ssh -L $PORT_ARG:127.0.0.1:$PORT_ARG root@${PUBLIC_IP:-<IP>}"
  echo "    lalu buka http://localhost:$PORT_ARG"
  echo "  Atau buka port panel untuk sementara (tutup lagi setelah HTTPS hidup):"
  echo "    sudo ufw allow $PORT_ARG/tcp"
  echo "  Setelah record A $DOMAIN -> ${PUBLIC_IP:-<IP>} aktif:"
  echo "    bash scripts/enable-domain.sh $DOMAIN && sudo ufw delete allow $PORT_ARG/tcp"
elif [ "$DO_DOMAIN" -eq 1 ]; then
  info "Panel : https://$DOMAIN (setelah DNS benar)"
else
  info "Panel : http://${PUBLIC_IP:-<IP>}:$PORT_ARG"
fi
info "User  : admin"
info "Pass  : ${FINAL_PASS:-<lihat .env>}"
if [ "$DRY_RUN" -eq 0 ]; then info "Catatan tersimpan di $NOTES (chmod 600)"; fi
echo
bold "Langkah berikutnya"
echo "  1. Buka panel, login, masuk menu WhatsApp Pairing."
echo "  2. Scan QR yang muncul (atau minta kode 8 digit) memakai nomor bot."
echo "  3. Setelah ONLINE, cek kesehatan: npm run doctor:pairing"
echo "  4. Update ke depannya cukup: bash scripts/update-vps.sh"
if [ -n "$PHONE_ARG" ]; then
  echo "  5. Kode pairing otomatis dicetak: pm2 logs cipismp-wa-bot --lines 60 | grep -i 'Kode pairing'"
fi
echo "╰────────────"
