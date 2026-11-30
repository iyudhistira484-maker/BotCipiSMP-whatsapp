#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
#  enable-panel.sh — aktifkan & amankan Cipi Panel di VPS (PM2)
# ═══════════════════════════════════════════════════════════════════════
#  Apa yang dilakukan script ini:
#   1. Backup .env (chmod 600) sebelum diubah
#   2. Set  PANEL_ENABLED=true, PANEL_HOST=0.0.0.0, PANEL_PORT, PANEL_USERNAME
#   3. Buat PANEL_PASSWORD & PANEL_SESSION_SECRET acak bila masih kosong
#   4. Restart proses PM2 `cipismp-wa-bot` (atau ecosystem.config.js)
#   5. Tunggu panel hidup (health check) lalu cetak URL login
#
#  Contoh:
#    bash scripts/enable-panel.sh
#    bash scripts/enable-panel.sh --port 8080 --user admin
#    bash scripts/enable-panel.sh --reset-password
#    bash scripts/enable-panel.sh --dry-run
#    bash scripts/enable-panel.sh --no-restart
# ═══════════════════════════════════════════════════════════════════════
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
ENV_FILE="$ROOT_DIR/.env"
ENV_EXAMPLE="$ROOT_DIR/.env.example"
PM2_APP="cipismp-wa-bot"

PORT_ARG=""
USER_ARG=""
PASS_ARG=""
RESET_PASSWORD=0
DO_RESTART=1
DRY_RUN=0

bold() { printf '\033[1;35m%s\033[0m\n' "$*"; }
ok() { printf '\033[1;32m✦ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m⚠ %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

usage() {
  cat <<'TXT'
Penggunaan: bash scripts/enable-panel.sh [opsi]

  --port <angka>      Port panel (default: ikuti .env, atau 3000)
  --user <nama>       Username login panel (default: admin)
  --password <teks>   Pakai password tertentu (minimal 10 karakter)
  --reset-password    Buat password acak baru walau .env sudah berisi
  --no-restart        Jangan restart PM2 (hanya ubah .env)
  --dry-run           Tampilkan rencana tanpa mengubah file/restart
  -h, --help          Tampilkan bantuan ini
TXT
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT_ARG="${2:-}"; shift 2 ;;
    --user) USER_ARG="${2:-}"; shift 2 ;;
    --password) PASS_ARG="${2:-}"; shift 2 ;;
    --reset-password) RESET_PASSWORD=1; shift ;;
    --no-restart) DO_RESTART=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Opsi tidak dikenal: $1 (pakai --help)" ;;
  esac
done

command -v node >/dev/null 2>&1 || die "Node.js belum terpasang. Jalankan dulu: bash install.sh"

if [ ! -f "$ENV_FILE" ]; then
  if [ -f "$ENV_EXAMPLE" ]; then
    cp "$ENV_EXAMPLE" "$ENV_FILE"
    chmod 600 "$ENV_FILE"
    warn "Belum ada .env — dibuat dari .env.example. Lengkapi OWNER_NUMBERS & konfigurasi lain dulu."
  else
    die ".env dan .env.example tidak ditemukan."
  fi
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

gen_password() {
  node -e 'process.stdout.write(require("crypto").randomBytes(15).toString("base64url"))'
}

gen_secret() {
  node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))'
}

CURRENT_PORT="$(env_get PANEL_PORT)"
[ -n "$CURRENT_PORT" ] || CURRENT_PORT="$(env_get PORT)"
[ -n "$CURRENT_PORT" ] || CURRENT_PORT="3000"
PORT="$CURRENT_PORT"
[ -n "$PORT_ARG" ] && PORT="$PORT_ARG"

CURRENT_USER="$(env_get PANEL_USERNAME)"
[ -n "$CURRENT_USER" ] || CURRENT_USER="admin"
PANEL_USER="$CURRENT_USER"
[ -n "$USER_ARG" ] && PANEL_USER="$USER_ARG"

CURRENT_PASS="$(env_get PANEL_PASSWORD)"
GEN_PASS=0
WRITE_PASS=0
if [ -n "$PASS_ARG" ]; then
  [ "${#PASS_ARG}" -ge 10 ] || die "Password minimal 10 karakter."
  PASSWORD="$PASS_ARG"
  WRITE_PASS=1
elif [ "$RESET_PASSWORD" -eq 1 ] || [ -z "$CURRENT_PASS" ]; then
  PASSWORD="$(gen_password)"
  GEN_PASS=1
  WRITE_PASS=1
else
  PASSWORD="$CURRENT_PASS"
fi

NEW_SECRET=0
CURRENT_SECRET="$(env_get PANEL_SESSION_SECRET)"
if [ -n "$CURRENT_SECRET" ]; then
  SECRET="$CURRENT_SECRET"
else
  SECRET="$(gen_secret)"
  NEW_SECRET=1
fi

case "$PORT" in
  ''|*[!0-9]*) die "Port tidak valid: $PORT" ;;
esac
[ "$PORT" -ge 1024 ] && [ "$PORT" -le 65535 ] || die "Port harus 1024-65535 (contoh: 3000)."
printf '%s' "$PANEL_USER" | grep -Eq '^[A-Za-z0-9_.-]{3,32}$' || die "Username harus 3-32 karakter (huruf/angka/_.-)."

# ── Deteksi port yang sudah dipakai proses lain (mis. Docker) ──────────
# Kasus nyata: port 3000 dipegang docker-proxy, sehingga panel gagal bind dan
# health check hanya melihat 404 dari proses lain. Deteksi ini mencegah panel
# "terlihat aktif" padahal sebenarnya tidak pernah hidup.
port_owner_pids() {
  command -v ss >/dev/null 2>&1 || return 0
  ss -lntpH 2>/dev/null | awk -v p=":$1" '$4 ~ p"$"' | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u | tr '\n' ' '
}

OWN_PIDS=" "
if command -v pm2 >/dev/null 2>&1; then
  OWN_PIDS=" $(pm2 pid "$PM2_APP" 2>/dev/null | tr -c '0-9\n' ' ' | tr '\n' ' ') "
fi

port_used_by_others() {
  local owner
  for owner in $(port_owner_pids "$1"); do
    case "$OWN_PIDS" in
      *" $owner "*) continue ;;
    esac
    printf '%s' "$owner"
    return 0
  done
  return 1
}

suggest_free_port() {
  local cand
  for cand in $(seq 3001 3010) 8080 8081 8443; do
    if ! port_used_by_others "$cand" >/dev/null; then printf '%s' "$cand"; return 0; fi
  done
  return 1
}

if OPER_PID="$(port_used_by_others "$PORT")"; then
  SUGGESTED="$(suggest_free_port 2>/dev/null || true)"
  if [ -z "$PORT_ARG" ] && [ -n "$SUGGESTED" ]; then
    warn "Port ${PORT} sudah dipakai proses lain (pid ${OPER_PID}) — panel dipindah ke port ${SUGGESTED}."
    PORT="$SUGGESTED"
  elif [ -n "$PORT_ARG" ]; then
    die "Port ${PORT} (--port) sudah dipakai proses lain (pid ${OPER_PID}). Pilih port lain${SUGGESTED:+, mis. --port ${SUGGESTED}}."
  else
    die "Port ${PORT} dipakai proses lain (pid ${OPER_PID}) dan tidak ada port pengganti yang kosong. Pakai --port <angka>."
  fi
fi

AIRLOCK="$(env_get PANEL_IP_ALLOWLIST)"

bold "✦ CipiSMP • enable-panel"
echo "│ Repo      : $ROOT_DIR"
echo "│ Port      : $PORT"
echo "│ Username  : $PANEL_USER"
echo "│ Password  : $([ "$GEN_PASS" -eq 1 ] && echo 'dibuat otomatis (dicetak di akhir)' || echo 'tetap seperti di .env')"
echo "│ Secret    : $([ "$NEW_SECRET" -eq 1 ] && echo 'dibuat baru' || echo 'tetap seperti di .env')"
[ -n "$AIRLOCK" ] && warn "PANEL_IP_ALLOWLIST terisi ($AIRLOCK) — pastikan IP kamu termasuk."
echo "╰────────────"

if [ "$DRY_RUN" -eq 1 ]; then
  warn "MODE DRY-RUN: .env tidak diubah & PM2 tidak direstart."
  exit 0
fi

BACKUP_FILE="${ENV_FILE}.bak-$(date +%Y%m%d-%H%M%S)-$$"
cp -p "$ENV_FILE" "$BACKUP_FILE"
chmod 600 "$BACKUP_FILE" 2>/dev/null || true

UPDATES=(
  "PANEL_ENABLED=true"
  "PANEL_HOST=0.0.0.0"
  "PANEL_PORT=${PORT}"
  "PANEL_USERNAME=${PANEL_USER}"
  "PANEL_SANDBOX_PREVIEW=false"
)
[ "$WRITE_PASS" -eq 1 ] && UPDATES+=("PANEL_PASSWORD=${PASSWORD}")
[ "$NEW_SECRET" -eq 1 ] && UPDATES+=("PANEL_SESSION_SECRET=${SECRET}")

node - "$ENV_FILE" "${UPDATES[@]}" <<'NODE'
const fs = require('fs');
const [file, ...pairs] = process.argv.slice(2);
let content = fs.readFileSync(file, 'utf8');
for (const pair of pairs) {
  const idx = pair.indexOf('=');
  if (idx <= 0) continue;
  const key = pair.slice(0, idx);
  const value = pair.slice(idx + 1);
  const re = new RegExp('^' + key + '=.*$', 'm');
  if (re.test(content)) content = content.replace(re, `${key}=${value}`);
  else content += `${content.endsWith('\n') ? '' : '\n'}${key}=${value}\n`;
}
fs.writeFileSync(file, content, { mode: 0o600 });
NODE
chmod 600 "$ENV_FILE"
ok ".env diperbarui (backup: $(basename "$BACKUP_FILE"))."

RESTARTED=0
if [ "$DO_RESTART" -eq 0 ]; then
  warn "Restart dilewati (--no-restart)."
elif command -v pm2 >/dev/null 2>&1; then
  if pm2 describe "$PM2_APP" >/dev/null 2>&1; then
    pm2 restart "$PM2_APP" --update-env >/dev/null 2>&1 && RESTARTED=1
  elif [ -f "$ROOT_DIR/ecosystem.config.js" ]; then
    pm2 start "$ROOT_DIR/ecosystem.config.js" >/dev/null 2>&1 && pm2 save >/dev/null 2>&1 && RESTARTED=1
  else
    pm2 restart all >/dev/null 2>&1 && RESTARTED=1
  fi
  if [ "$RESTARTED" -eq 1 ]; then
    ok "PM2 direstart."
  else
    warn "PM2 gagal direstart otomatis. Jalankan: pm2 restart $PM2_APP"
  fi
else
  warn "PM2 tidak ditemukan. Restart bot secara manual (systemd/start.sh)."
fi

panel_alive() {
  # Bukan hanya status 200: port bisa dipakai proses lain (mis. container Docker)
  # yang membalas 200/404 dengan isi berbeda. Cek tanda khas Cipi Panel.
  node -e '
    const url = process.argv[1];
    fetch(url, { signal: AbortSignal.timeout(2500) })
      .then(async (r) => {
        const text = await r.text().catch(() => "");
        const isPanel = /cipisamp-wa-bot/.test(text) || /usingGeneratedPin|twoFactorEnabled/.test(text);
        process.exit(r.ok && isPanel ? 0 : 1);
      })
      .catch(() => process.exit(1));
  ' "$1" 2>/dev/null
}

ALIVE=0
if [ "$DO_RESTART" -eq 1 ]; then
  echo "◦ Menunggu panel hidup di 127.0.0.1:${PORT} ..."
  for _ in $(seq 1 25); do
    if panel_alive "http://127.0.0.1:${PORT}/healthz" || panel_alive "http://127.0.0.1:${PORT}/api/auth/status"; then
      ALIVE=1
      break
    fi
    sleep 1
  done
fi

PUBLIC_IP="$(curl -fsS --max-time 4 https://api.ipify.org 2>/dev/null || true)"
if [ -z "$PUBLIC_IP" ]; then
  PUBLIC_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
fi

echo
bold "══════ ʀɪɴɢᴋᴀsᴀɴ ══════"
if [ "$ALIVE" -eq 1 ]; then
  ok "Panel aktif & membalas health check."
else
  warn "Panel belum membalas di 127.0.0.1:${PORT}."
  echo "  Cek log: pm2 logs $PM2_APP --lines 40 --nostream"
fi
if [ -n "$PUBLIC_IP" ]; then
  echo "✦ URL login  : http://${PUBLIC_IP}:${PORT}"
else
  echo "✦ URL login  : http://<IP-VPS>:${PORT}"
fi
echo "✦ Username   : ${PANEL_USER}"
if [ "$GEN_PASS" -eq 1 ]; then
  echo "✦ Password   : ${PASSWORD}"
  echo "  (hanya dicetak sekali — simpan di tempat aman)"
else
  echo "✦ Password   : sesuai PANEL_PASSWORD di .env"
fi
if [ "$NEW_SECRET" -eq 1 ]; then
  echo "✦ Session    : secret baru dibuat → semua sesi lama otomatis logout."
fi
echo
echo "Langkah berikutnya:"
echo "  1. Buka URL di browser HP/laptop, login, lalu aktifkan 2FA di menu Security."
echo "  2. Kalau belum bisa dibuka dari luar, izinkan port di firewall:"
echo "       sudo ufw allow ${PORT}/tcp"
echo "     (Pterodactyl/cloud: buka port yang sama di panel hosting/security group)"
echo "  3. Untuk HTTPS (disarankan), arahkan domain ke IP VPS lalu pakai reverse proxy"
echo "     seperti Caddy/Nginx, atau Cloudflare Tunnel tanpa membuka port."
echo
warn "Panel memakai HTTP biasa. Jangan pakai password yang sama dengan akun lain."
