#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
#  env-keys.sh — kelola .env tanpa ribet: bersihkan komentar, ganti API key
# ═══════════════════════════════════════════════════════════════════════
#  Perintah:
#    clean   Hapus semua baris komentar (#) & baris kosong dari .env
#            supaya enak dibaca/diedit pakai nano. Otomatis backup dulu.
#    ptero   Isi/ganti PTERO_PANEL_URL, PTERO_CLIENT_API_KEY, PTERO_SERVER_ID
#            (bisa interaktif, bisa lewat flag, bisa langsung diuji)
#    mc      Isi/ganti MC_HOST (Java), MC_BEDROCK_HOST (Bedrock/Geyser), port
#    rcon    Isi/ganti RCON_HOST, RCON_PORT, RCON_PASSWORD + tes koneksi
#    edit    Buka .env di nano (atau $EDITOR), permission 600
#    show    Tampilkan nilai penting dengan API key disamarkan
#
#  Contoh:
#    bash scripts/env-keys.sh clean
#    bash scripts/env-keys.sh ptero --key ptlc_xxxx --server a1b2c3d4 --test
#    bash scripts/env-keys.sh mc --java cipismp.my.id --bedrock bedrock.cipismp.my.id
#    bash scripts/env-keys.sh rcon --host 127.0.0.1 --port 25575 --password rahasia --test
#    bash scripts/env-keys.sh edit
#    bash scripts/env-keys.sh show
# ═══════════════════════════════════════════════════════════════════════
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
ENV_FILE="$ROOT_DIR/.env"
PM2_APP="cipismp-wa-bot"

CMD="${1:-}"
[ $# -gt 0 ] && shift || true

PTERO_KEY=""
PTERO_URL=""
PTERO_SERVER=""
MC_JAVA=""
MC_BEDROCK=""
MC_PORT_ARG=""
MC_BEDROCK_PORT_ARG=""
RCON_HOST_ARG=""
RCON_PORT_ARG=""
RCON_PASS=""
DISCOVER=0
FROM_PANEL=0
DO_TEST=0
DO_DEBUG=0
DO_RESTART=1
DRY_RUN=0

clean_host() {
  printf '%s' "$1" \
    | tr -d ' \t\r' \
    | sed -E 's#^[a-zA-Z]+://##; s#/.*$##; s#\.[[:space:]]*$##'
}

bold() { printf '\033[1;35m%s\033[0m\n' "$*"; }
ok() { printf '\033[1;32m✦ %s\033[0m\n' "$*"; }
info() { printf '\033[1;36m• %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m⚠ %s\033[0m\n' "$*"; }
dim() { printf '\033[2m  %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

usage() {
  cat <<'TXT'
Penggunaan: bash scripts/env-keys.sh <perintah> [opsi]

Perintah:
  clean            Hapus baris komentar (#) & baris kosong di .env (backup dulu)
  ptero            Ganti URL / Client API Key / Server ID Pterodactyl
  mc               Ganti alamat IP Java & Bedrock/Geyser (MC_HOST / MC_BEDROCK_HOST)
  rcon             Ganti RCON_HOST / RCON_PORT / RCON_PASSWORD + tes koneksi
  edit             Buka .env di nano (atau $EDITOR)
  show             Tampilkan konfigurasi penting (API key disamarkan)

Opsi perintah mc:
  --java <HOST>         Alamat Java Edition, contoh cipismp.my.id
  --bedrock <HOST>      Alamat Bedrock/Geyser, contoh bedrock.cipismp.my.id
  --port <PORT>         Port Java (default 25565)
  --bedrock-port <PORT> Port Bedrock (default 19132)

Opsi perintah rcon:
  --host <IP>           Host RCON (default 127.0.0.1)
  --port <PORT>         Port RCON (default 25575) — alias: --rcon-port
  --password <PASS>     rcon.password dari server.properties
  --test                Uji koneksi + autentikasi + command "list"
  --discover            Cari server MC di VPS ini (volume Wings/Docker) + IP/port RCON
  --from-panel          Baca server.properties & IP node lewat Pterodactyl API
                        (butuh Client API Key yang valid)

Opsi perintah ptero:
  --key <API_KEY>       Client API key dari panel (diawali ptlc_)
  --url <PANEL_URL>     URL panel, contoh https://panel.domainkamu.com
  --server <SERVER_ID>  Server ID (8 karakter, ada di URL panel/server/<id>)
  --test                Uji koneksi + key baru ke panel (butuh internet)
  --debug               Mode --test + tampilkan status HTTP, header & body balasan
  --no-restart          Jangan restart PM2 setelah menyimpan
  (tanpa flag = mode interaktif, key diketik tanpa terlihat)

Opsi umum:
  --dry-run        Tampilkan rencana tanpa mengubah file
  -h, --help       Bantuan ini
TXT
}

case "$CMD" in
  -h|--help|help|"") usage; exit 0 ;;
  clean|ptero|mc|rcon|edit|show) ;;
  *) usage; die "Perintah tidak dikenal: $CMD" ;;
esac

HAS_FLAGS=$#
while [ $# -gt 0 ]; do
  case "$1" in
    --key) PTERO_KEY="${2:-}"; shift 2 ;;
    --url) PTERO_URL="${2:-}"; shift 2 ;;
    --server) PTERO_SERVER="${2:-}"; shift 2 ;;
    --java) MC_JAVA="${2:-}"; shift 2 ;;
    --bedrock) MC_BEDROCK="${2:-}"; shift 2 ;;
    --rcon-port) RCON_PORT_ARG="${2:-}"; shift 2 ;;
    --port)
      # --port dipakai bersama: untuk `mc` = port Java, untuk `rcon` = port RCON
      if [ "$CMD" = "rcon" ]; then RCON_PORT_ARG="${2:-}"; else MC_PORT_ARG="${2:-}"; fi
      shift 2
      ;;
    --bedrock-port) MC_BEDROCK_PORT_ARG="${2:-}"; shift 2 ;;
    --host) RCON_HOST_ARG="${2:-}"; shift 2 ;;
    --password) RCON_PASS="${2:-}"; shift 2 ;;
    --discover) DISCOVER=1; shift ;;
    --from-panel) FROM_PANEL=1; shift ;;
    --test) DO_TEST=1; shift ;;
    --debug) DO_DEBUG=1; DO_TEST=1; shift ;;
    --no-restart) DO_RESTART=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Opsi tidak dikenal: $1 (pakai --help)" ;;
  esac
done

command -v node >/dev/null 2>&1 || die "Node.js tidak ditemukan."
[ -f "$ENV_FILE" ] || die ".env tidak ditemukan di $ROOT_DIR (jalankan: bash install.sh)"


SUDO=""
[ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && SUDO="sudo"

backup_env() {
  local backup="${ENV_FILE}.bak-env-$(date +%Y%m%d-%H%M%S)-$$"
  cp -p "$ENV_FILE" "$backup"
  chmod 600 "$backup" 2>/dev/null || true
  ok "Backup: $(basename "$backup")"
}

mask() {
  node -e '
    const v = String(process.argv[1] || "");
    if (!v) process.stdout.write("(kosong)");
    else if (v.length <= 8) process.stdout.write(v.slice(0, 2) + "•••" + v.slice(-1));
    else process.stdout.write(v.slice(0, 4) + "•••" + v.slice(-2) + " (" + v.length + " karakter)");
  ' "$1"
}


env_get() {
  node -e '
    const fs = require("fs");
    const [file, key] = process.argv.slice(1);
    const re = new RegExp("^" + key + "=(.*)$", "gm");
    const text = fs.readFileSync(file, "utf8");
    let m;
    let last = null;
    while ((m = re.exec(text)) !== null) last = m[1];
    if (last === null) process.exit(0);
    let v = last.trim();
    const quoted =
      (v.startsWith(String.fromCharCode(34)) && v.endsWith(String.fromCharCode(34))) ||
      (v.startsWith(String.fromCharCode(39)) && v.endsWith(String.fromCharCode(39)));
    if (quoted) {
      const q = v[0];
      v = v.slice(1, -1);
      if (q === String.fromCharCode(34)) {
        v = v.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\"/g, String.fromCharCode(34)).replace(/\\\\/g, "\\");
      }
    } else {
      const i = v.indexOf("#");
      if (i >= 0) v = v.slice(0, i).trim();
    }
    process.stdout.write(v);
  ' "$ENV_FILE" "$1" 2>/dev/null || true
}

env_insert_after() {
  node - "$ENV_FILE" "$1" "$2" <<'NODE'
const fs = require('fs');
const [file, anchor, pair] = process.argv.slice(2);
let content = fs.readFileSync(file, 'utf8');
const key = pair.split('=')[0];
if (new RegExp('^' + key + '=', 'm').test(content)) process.exit(0);
const lines = content.split('\n');
const i = lines.findIndex((l) => new RegExp('^' + anchor + '=').test(l));
if (i >= 0) lines.splice(i + 1, 0, pair);
else lines.push(pair);
fs.writeFileSync(file, lines.join('\n'), { mode: 0o600 });
NODE
}
env_set() {
  node - "$ENV_FILE" "$@" <<'NODE'
const fs = require('fs');
const [file, ...pairs] = process.argv.slice(2);
let content = fs.readFileSync(file, 'utf8');

// dotenv memotong nilai pada '#' / spasi; bungkus tanda kutip bila perlu
const encode = (value) => {
  const needQuote = /[\s#"']/.test(value) || value.includes('\\');
  if (!needQuote) return value;
  return '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
};

for (const pair of pairs) {
  const idx = pair.indexOf('=');
  if (idx <= 0) continue;
  const key = pair.slice(0, idx);
  const value = encode(pair.slice(idx + 1));
  const lines = content.split('\n');
  const out = [];
  let written = false;
  for (const line of lines) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
    if (m && m[1] === key) {
      // tulis sekali di posisi pertama, buang duplikat lama
      if (!written) {
        out.push(`${key}=${value}`);
        written = true;
      }
      continue;
    }
    out.push(line);
  }
  if (!written) out.push(`${key}=${value}`);
  content = out.join('\n');
}
fs.writeFileSync(file, content, { mode: 0o600 });
NODE
  chmod 600 "$ENV_FILE" 2>/dev/null || true
}

# Peringatan kunci ganda: dotenv memakai nilai TERAKHIR, mudah bikin bingung
if [ "$CMD" != "clean" ]; then
  DUP_KEYS="$(grep -oE '^[A-Za-z_][A-Za-z0-9_]*=' "$ENV_FILE" 2>/dev/null | tr -d '=' | sort | uniq -d | paste -sd, - || true)"
  if [ -n "${DUP_KEYS:-}" ]; then
    warn "Kunci ganda di .env: ${DUP_KEYS}"
    dim "Bot memakai nilai TERAKHIR. Rapikan otomatis: bash scripts/env-keys.sh clean"
  fi
fi

# Variabel lingkungan warisan (PM2 / PTY Cipi Panel) bisa menimpa .env pada versi lama.
# Sejak config.js memakai override:true, .env selalu menang — di sini hanya diberi tahu.
if [ "$CMD" != "clean" ]; then
  for VAR_KEY in PTERO_PANEL_URL PTERO_CLIENT_API_KEY PTERO_SERVER_ID RCON_HOST RCON_PORT RCON_PASSWORD MC_HOST MC_BEDROCK_HOST; do
    ENV_VAL="$(printenv "$VAR_KEY" 2>/dev/null || true)"
    FILE_VAL="$(env_get "$VAR_KEY")"
    if [ -n "${ENV_VAL:-}" ] && [ "$ENV_VAL" != "$FILE_VAL" ]; then
      warn "Variabel lingkungan ${VAR_KEY} berbeda dari .env — .env yang dipakai."
      dim "  environment: ${ENV_VAL:0:60}"
      dim "  .env       : ${FILE_VAL:0:60}"
      dim "  Bersihkan: pm2 restart cipismp-wa-bot --update-env (atau buka terminal baru)"
    fi
  done
fi

# ── clean: buang komentar & baris kosong ───────────────────────────────
if [ "$CMD" = "clean" ]; then
  bold "Bersihkan .env dari komentar"
  BEFORE=$(grep -c "" "$ENV_FILE" || true)
  AFTER=$(grep -cvE '^\s*(#|$)' "$ENV_FILE" || true)
  info "Baris sekarang : $BEFORE"
  info "Setelah bersih : $AFTER (tanpa komentar & baris kosong)"
  if [ "$DRY_RUN" = 1 ]; then
    warn "DRY-RUN: file tidak diubah."
    exit 0
  fi
  COUNTS=$(node - "$ENV_FILE" <<'NODE'
const fs = require('fs');
const file = process.argv[2];
const lines = fs.readFileSync(file, 'utf8').split('\n');
const meaningful = lines.filter((line) => line.trim() !== '');
const kept = meaningful.filter((line) => !/^\s*#/.test(line));
const removed = meaningful.length - kept.length;

// Kunci ganda berbahaya: dotenv memakai nilai TERAKHIR, sedangkan mata manusia melihat yang pertama
const lastValue = new Map();
for (const line of kept) {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
  if (m) lastValue.set(m[1], line);
}
const seen = new Set();
const deduped = [];
let duplicates = 0;
for (const line of kept) {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
  if (!m) {
    deduped.push(line);
    continue;
  }
  if (seen.has(m[1])) {
    duplicates += 1;
    continue;
  }
  seen.add(m[1]);
  deduped.push(lastValue.get(m[1]));
}
process.stdout.write(`${removed} ${duplicates} ${deduped.length}`);
NODE
)
  COMMENT_COUNT="${COUNTS%% *}"
  REST_COUNTS="${COUNTS#* }"
  DUP_COUNT="${REST_COUNTS%% *}"
  FINAL_COUNT="${REST_COUNTS#* }"

  if [ "${COMMENT_COUNT:-0}" -eq 0 ] && [ "${DUP_COUNT:-0}" -eq 0 ]; then
    ok ".env sudah bersih (tanpa komentar & tanpa kunci ganda) — tidak ada yang diubah."
    exit 0
  fi

  backup_env
  node - "$ENV_FILE" <<'NODE'
const fs = require('fs');
const file = process.argv[2];
const lines = fs.readFileSync(file, 'utf8').split('\n');
const kept = lines
  .filter((line) => line.trim() !== '')
  .filter((line) => !/^\s*#/.test(line));
const lastValue = new Map();
for (const line of kept) {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
  if (m) lastValue.set(m[1], line);
}
const seen = new Set();
const deduped = [];
for (const line of kept) {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
  if (!m) {
    deduped.push(line);
    continue;
  }
  if (seen.has(m[1])) continue;
  seen.add(m[1]);
  deduped.push(lastValue.get(m[1]));
}
fs.writeFileSync(file, deduped.join('\n') + '\n', { mode: 0o600 });
NODE
  chmod 600 "$ENV_FILE" 2>/dev/null || true
  ok ".env bersih: ${FINAL_COUNT} baris, siap diedit pakai nano."
  if [ "${DUP_COUNT:-0}" -gt 0 ]; then
    ok "${DUP_COUNT} baris kunci ganda dihapus (nilai terakhir dipertahankan — itulah yang dipakai bot)."
  fi

  dim "Edit: bash scripts/env-keys.sh edit"
  exit 0
fi

# ── edit: buka nano ────────────────────────────────────────────────────
if [ "$CMD" = "edit" ]; then
  EDITOR_CMD="${EDITOR:-nano}"
  command -v "$EDITOR_CMD" >/dev/null 2>&1 || die "$EDITOR_CMD tidak terpasang. Pasang: sudo apt install -y nano"
  chmod 600 "$ENV_FILE" 2>/dev/null || true
  bold "Edit .env dengan $EDITOR_CMD"
  dim "Simpan: Ctrl+O lalu Enter   |   Keluar: Ctrl+X"
  dim "Cari nilai: Ctrl+W lalu ketik PTERO_CLIENT_API_KEY"
  exec "$EDITOR_CMD" "$ENV_FILE"
fi

# ── show: ringkasan (key disamarkan) ──────────────────────────────────
if [ "$CMD" = "show" ]; then
  bold "Konfigurasi .env (rahasia disamarkan)"
  printf '  %-24s %s\n' "PTERO_PANEL_URL" "$(env_get PTERO_PANEL_URL)"
  printf '  %-24s %s\n' "PTERO_CLIENT_API_KEY" "$(mask "$(env_get PTERO_CLIENT_API_KEY)")"
  printf '  %-24s %s\n' "PTERO_SERVER_ID" "$(env_get PTERO_SERVER_ID)"
  printf '  %-24s %s\n' "RCON_PASSWORD" "$(mask "$(env_get RCON_PASSWORD)")"
  printf '  %-24s %s\n' "DOWNLOAD_QUALITY" "$(env_get DOWNLOAD_QUALITY)"
  printf '  %-24s %s\n' "TIKTOK_API_KEY" "$(mask "$(env_get TIKTOK_API_KEY)")"
  printf '  %-24s %s\n' "IG_API_KEY" "$(mask "$(env_get IG_API_KEY)")"
  printf '  %-24s %s\n' "MC_HOST (Java)" "$(env_get MC_HOST)"
  printf '  %-24s %s\n' "MC_BEDROCK_HOST" "$(env_get MC_BEDROCK_HOST)"
  printf '  %-24s %s\n' "MC_PORT" "$(env_get MC_PORT)"
  printf '  %-24s %s\n' "MC_BEDROCK_PORT" "$(env_get MC_BEDROCK_PORT)"
  printf '  %-24s %s\n' "PANEL_PORT" "$(env_get PANEL_PORT)"
  exit 0
fi

# ── rcon: kredensial + diagnosa ───────────────────────────────────────
if [ "$CMD" = "rcon" ]; then
  bold "RCON Minecraft (jalur cadangan saat Pterodactyl API gagal)"

  if [ "$DISCOVER" = 1 ]; then
    node "$ROOT_DIR/scripts/find-mc-rcon.js" || true
    exit 0
  fi

  if [ "$FROM_PANEL" = 1 ]; then
    node "$ROOT_DIR/scripts/ptero-discover.js" || true
    exit 0
  fi

  CURRENT_HOST="$(env_get RCON_HOST)"
  CURRENT_PORT="$(env_get RCON_PORT)"
  CURRENT_PASS="$(env_get RCON_PASSWORD)"

  [ -n "$RCON_HOST_ARG" ] || RCON_HOST_ARG="${CURRENT_HOST:-127.0.0.1}"
  [ -n "$RCON_PORT_ARG" ] || RCON_PORT_ARG="${CURRENT_PORT:-25575}"
  [ -n "$RCON_PASS" ] || RCON_PASS="$CURRENT_PASS"

  if [ -t 0 ] && [ "$HAS_FLAGS" -eq 0 ]; then
    printf 'Host RCON (IP VPS/server MC) [%s]: ' "$RCON_HOST_ARG"
    read -r IN_HOST || true
    [ -n "${IN_HOST:-}" ] && RCON_HOST_ARG="$IN_HOST"

    printf 'Port RCON [%s]: ' "$RCON_PORT_ARG"
    read -r IN_PORT || true
    [ -n "${IN_PORT:-}" ] && RCON_PORT_ARG="$IN_PORT"

    printf 'Password RCON (kosongkan = pakai tersimpan): '
    if ! read -rs IN_PASS; then IN_PASS=""; fi
    printf '\n'
    [ -n "${IN_PASS:-}" ] && RCON_PASS="$IN_PASS"
  fi

  RCON_HOST_ARG="$(clean_host "$RCON_HOST_ARG")"
  [ -n "$RCON_HOST_ARG" ] || die "Host RCON kosong."
  RAW_RPORT="$RCON_PORT_ARG"
  RCON_PORT_ARG="$(printf '%s' "${RCON_PORT_ARG:-}" | tr -cd '0-9')"
  if ! printf '%s' "$RCON_PORT_ARG" | grep -qE '^[0-9]{1,5}$'; then
    warn "Port RCON '${RAW_RPORT}' tidak valid — memakai 25575."
    RCON_PORT_ARG=25575
  elif [ "$RCON_PORT_ARG" -lt 1 ] || [ "$RCON_PORT_ARG" -gt 65535 ]; then
    warn "Port RCON '${RAW_RPORT}' di luar rentang — memakai 25575."
    RCON_PORT_ARG=25575
  fi

  change_needed=1
  if [ "$RCON_HOST_ARG" = "$CURRENT_HOST" ] && [ "$RCON_PORT_ARG" = "${CURRENT_PORT:-25575}" ] && [ "$RCON_PASS" = "$CURRENT_PASS" ]; then
    change_needed=0
  fi

  info "RCON sekarang : ${CURRENT_HOST:-(kosong)}:${CURRENT_PORT:-(kosong)} (password $(mask "$CURRENT_PASS"))"
  echo
  info "Akan disimpan:"
  dim "RCON_HOST=${RCON_HOST_ARG}"
  dim "RCON_PORT=${RCON_PORT_ARG}"
  dim "RCON_PASSWORD=$(mask "$RCON_PASS")"

  if [ "$DRY_RUN" = 1 ]; then
    warn "DRY-RUN: .env tidak diubah."
    exit 0
  fi

  if [ -z "$RCON_PASS" ]; then
    warn "Password RCON kosong — bot tidak akan bisa memakai RCON."
    dim "Isi rcon.password di server.properties, restart server MC, lalu ulangi."
  fi

  if [ "$change_needed" -eq 1 ]; then
    backup_env
    env_set \
      "RCON_HOST=${RCON_HOST_ARG}" \
      "RCON_PORT=${RCON_PORT_ARG}" \
      "RCON_PASSWORD=${RCON_PASS}"
    ok "Kredensial RCON tersimpan di .env (permission 600)."
  else
    info "Tidak ada perubahan nilai — .env dibiarkan apa adanya."
  fi

  if [ "$DO_TEST" -eq 1 ]; then
    bold "Uji koneksi RCON"
    if node - <<'NODE'
const ptero = require('./lib/ptero');
(async () => {
  const t0 = Date.now();
  const res = await ptero.sendRconCommand('list');
  console.log(`  ✓ Tersambung + login dalam ${Date.now() - t0} ms`);
  const first = String(res.response || '').trim().split('\n')[0];
  if (first) console.log(`  ✓ Balasan server: ${first.slice(0, 160)}`);
  process.exit(0);
})().catch((err) => {
  const msg = String(err.message || err);
  console.error(`  ✗ ${msg.slice(0, 200)}`);
  const hint = ptero.rconHint(msg);
  if (hint) console.error(`    ${hint}`);
  process.exit(1);
});
NODE
    then
      ok "RCON VALID — bot bisa mengirim pesan ke Minecraft lewat RCON."
    else
      warn "RCON gagal. Perbaiki sesuai petunjuk di atas, lalu ulangi:"
      dim "bash scripts/env-keys.sh rcon --test"
    fi
  else
    info "Lewati uji koneksi (tambahkan --test untuk memeriksa RCON)."
  fi

  if [ "$change_needed" -eq 1 ] && [ "$DO_RESTART" -eq 1 ] && command -v pm2 >/dev/null 2>&1; then
    pm2 restart "$PM2_APP" --update-env >/dev/null 2>&1 \
      && ok "PM2 '$PM2_APP' direstart dengan env baru." \
      || warn "Gagal restart PM2 — jalankan manual: pm2 restart $PM2_APP --update-env"
  fi

  dim "Uji di WhatsApp: .bcall <pesan>, atau .console list"
  exit 0
fi

# ── mc: alamat IP Java & Bedrock ──────────────────────────────────────
if [ "$CMD" = "mc" ]; then
  bold "Alamat server Minecraft (Java & Bedrock)"

  CURRENT_JAVA="$(env_get MC_HOST)"
  CURRENT_BEDROCK="$(env_get MC_BEDROCK_HOST)"
  CURRENT_PORT="$(env_get MC_PORT)"
  CURRENT_BPORT="$(env_get MC_BEDROCK_PORT)"

  [ -n "$MC_JAVA" ] || MC_JAVA="$CURRENT_JAVA"
  [ -n "$MC_BEDROCK" ] || MC_BEDROCK="$CURRENT_BEDROCK"
  [ -n "$MC_PORT_ARG" ] || MC_PORT_ARG="${CURRENT_PORT:-25565}"
  [ -n "$MC_BEDROCK_PORT_ARG" ] || MC_BEDROCK_PORT_ARG="${CURRENT_BPORT:-19132}"

  if [ -t 0 ]; then
    if [ "$HAS_FLAGS" -eq 0 ] || [ -z "$MC_JAVA" ]; then
      printf 'IP Java Edition   [%s]: ' "${MC_JAVA:-cipismp.my.id}"
      read -r IN_JAVA || true
      [ -n "${IN_JAVA:-}" ] && MC_JAVA="$IN_JAVA"
    fi

    if [ "$HAS_FLAGS" -eq 0 ] || [ -z "$MC_BEDROCK" ]; then
      printf 'IP Bedrock/Geyser [%s]: ' "${MC_BEDROCK:-bedrock.cipismp.my.id}"
      read -r IN_BEDROCK || true
      [ -n "${IN_BEDROCK:-}" ] && MC_BEDROCK="$IN_BEDROCK"
    fi
  fi

  MC_JAVA="$(clean_host "$MC_JAVA")"
  MC_BEDROCK="$(clean_host "$MC_BEDROCK")"

  [ -n "$MC_JAVA" ] || die "IP Java masih kosong."
  [ -n "$MC_BEDROCK" ] || die "IP Bedrock masih kosong."
  printf '%s' "$MC_JAVA" | grep -qE '^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$' \
    || die "IP Java tidak valid: '$MC_JAVA'"
  printf '%s' "$MC_BEDROCK" | grep -qE '^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$' \
    || die "IP Bedrock tidak valid: '$MC_BEDROCK'"
  # Port: ambil digit saja; isi aneh di .env (mis. "-") diganti default, bukan menggagalkan perintah
  RAW_PORT="$MC_PORT_ARG"
  MC_PORT_ARG="$(printf '%s' "${MC_PORT_ARG:-}" | tr -cd '0-9')"
  if ! printf '%s' "$MC_PORT_ARG" | grep -qE '^[0-9]{1,5}$'; then
    warn "Port Java '${RAW_PORT}' tidak valid — memakai 25565."
    MC_PORT_ARG=25565
  elif [ "$MC_PORT_ARG" -lt 1 ] || [ "$MC_PORT_ARG" -gt 65535 ]; then
    warn "Port Java '${RAW_PORT}' di luar rentang 1-65535 — memakai 25565."
    MC_PORT_ARG=25565
  fi

  RAW_BPORT="$MC_BEDROCK_PORT_ARG"
  MC_BEDROCK_PORT_ARG="$(printf '%s' "${MC_BEDROCK_PORT_ARG:-}" | tr -cd '0-9')"
  if ! printf '%s' "$MC_BEDROCK_PORT_ARG" | grep -qE '^[0-9]{1,5}$'; then
    warn "Port Bedrock '${RAW_BPORT}' tidak valid — memakai 19132."
    MC_BEDROCK_PORT_ARG=19132
  elif [ "$MC_BEDROCK_PORT_ARG" -lt 1 ] || [ "$MC_BEDROCK_PORT_ARG" -gt 65535 ]; then
    warn "Port Bedrock '${RAW_BPORT}' di luar rentang 1-65535 — memakai 19132."
    MC_BEDROCK_PORT_ARG=19132
  fi

  info "IP Java sekarang   : ${CURRENT_JAVA:-(kosong)} (port ${CURRENT_PORT:-(kosong)})"
  info "IP Bedrock sekarang: ${CURRENT_BEDROCK:-(kosong)} (port ${CURRENT_BPORT:-(kosong)})"
  echo
  info "Akan disimpan:"
  dim "MC_HOST=${MC_JAVA}"
  dim "MC_PORT=${MC_PORT_ARG}"
  dim "MC_BEDROCK_HOST=${MC_BEDROCK}"
  dim "MC_BEDROCK_PORT=${MC_BEDROCK_PORT_ARG}"

  if [ "$DRY_RUN" = 1 ]; then
    warn "DRY-RUN: .env tidak diubah."
    exit 0
  fi

  if [ "$MC_JAVA" = "$CURRENT_JAVA" ] && [ "$MC_BEDROCK" = "$CURRENT_BEDROCK" ] \
     && [ "$MC_PORT_ARG" = "${CURRENT_PORT:-25565}" ] \
     && [ "$MC_BEDROCK_PORT_ARG" = "${CURRENT_BPORT:-19132}" ]; then
    ok "Tidak ada perubahan — .env dibiarkan apa adanya."
    exit 0
  fi

  backup_env
  env_insert_after MC_PORT "MC_BEDROCK_HOST=${MC_BEDROCK}"
  env_insert_after MC_BEDROCK_HOST "MC_BEDROCK_PORT=${MC_BEDROCK_PORT_ARG}"
  env_set \
    "MC_HOST=${MC_JAVA}" \
    "MC_PORT=${MC_PORT_ARG}" \
    "MC_BEDROCK_HOST=${MC_BEDROCK}" \
    "MC_BEDROCK_PORT=${MC_BEDROCK_PORT_ARG}"
  ok "Alamat server tersimpan: Java ${MC_JAVA}:${MC_PORT_ARG} • Bedrock ${MC_BEDROCK}:${MC_BEDROCK_PORT_ARG}"

  if [ "$DO_RESTART" -eq 1 ] && command -v pm2 >/dev/null 2>&1; then
    pm2 restart "$PM2_APP" --update-env >/dev/null 2>&1 \
      && ok "PM2 '$PM2_APP' direstart dengan env baru." \
      || warn "Gagal restart PM2 — jalankan manual: pm2 restart $PM2_APP --update-env"
  else
    dim "Restart dilewati. Terapkan manual: pm2 restart $PM2_APP --update-env"
  fi

  dim "Uji tampilan di WhatsApp: kirim .server ke bot"
  exit 0
fi

# ── ptero: ganti kredensial Pterodactyl ───────────────────────────────
bold "Ganti kredensial Pterodactyl"
CURRENT_URL="$(env_get PTERO_PANEL_URL)"
CURRENT_SERVER="$(env_get PTERO_SERVER_ID)"
info "URL panel sekarang    : ${CURRENT_URL:-(kosong)}"
info "Server ID sekarang    : ${CURRENT_SERVER:-(kosong)}"
info "Client key sekarang   : $(mask "$(env_get PTERO_CLIENT_API_KEY)")"

CURRENT_KEY="$(env_get PTERO_CLIENT_API_KEY)"
[ -n "$PTERO_URL" ] || PTERO_URL="$CURRENT_URL"
[ -n "$PTERO_SERVER" ] || PTERO_SERVER="$CURRENT_SERVER"
[ -n "$PTERO_KEY" ] || PTERO_KEY="$CURRENT_KEY"

# Mode interaktif (ada terminal): tawarkan nilai sekarang sebagai default.
# Tanpa terminal (mis. dari skrip/CI) ATAU mode --test tanpa flag: pakai nilai tersimpan.
if [ -t 0 ] && { [ "$DO_TEST" -eq 0 ] || [ "$HAS_FLAGS" -gt 0 ]; }; then
  printf 'URL panel [%s]: ' "${PTERO_URL:-https://panel.domainkamu.com}"
  read -r INPUT_URL || true
  [ -n "${INPUT_URL:-}" ] && PTERO_URL="${INPUT_URL%/}"

  printf 'Server ID [%s]: ' "${PTERO_SERVER:-8 karakter dari URL panel/server/<id>}"
  read -r INPUT_SERVER || true
  [ -n "${INPUT_SERVER:-}" ] && PTERO_SERVER="$INPUT_SERVER"

  printf 'Client API Key baru (kosongkan untuk memakai yang tersimpan): '
  if ! read -rs INPUT_KEY; then INPUT_KEY=""; fi
  printf '\n'
  [ -n "${INPUT_KEY:-}" ] && PTERO_KEY="$INPUT_KEY"
fi

[ -n "$PTERO_KEY" ] || die "Client API Key kosong — tidak ada yang diubah."
PTERO_URL="${PTERO_URL%/}"
printf '%s' "$PTERO_URL" | grep -qE '^https?://[^/]+' || die "URL panel tidak valid: '$PTERO_URL'"
if printf '%s' "$PTERO_KEY" | grep -qE '^ptla_'; then
  die "Itu Application API Key (ptla_). Yang dibutuhkan CLIENT API Key (ptlc_) dari Account → API Credentials."
fi
printf '%s' "$PTERO_KEY" | grep -qE '^ptlc_' || warn "Key tidak diawali 'ptlc_' — pastikan ini Client API Key (bukan Application key)."
printf '%s' "$PTERO_SERVER" | grep -qE '^[A-Za-z0-9-]{4,16}$' || die "Server ID tidak valid: '$PTERO_SERVER'"

echo
info "Akan disimpan:"
dim "PTERO_PANEL_URL=${PTERO_URL}"
dim "PTERO_CLIENT_API_KEY=$(mask "$PTERO_KEY")"
dim "PTERO_SERVER_ID=${PTERO_SERVER}"

if [ "$DRY_RUN" = 1 ]; then
  warn "DRY-RUN: .env tidak diubah."
  exit 0
fi

CHANGED=1
if [ "$PTERO_URL" = "$CURRENT_URL" ] && [ "$PTERO_KEY" = "$CURRENT_KEY" ] && [ "$PTERO_SERVER" = "$CURRENT_SERVER" ]; then
  CHANGED=0
  info "Tidak ada perubahan nilai — .env dibiarkan apa adanya."
fi

if [ "$CHANGED" -eq 1 ]; then
  backup_env
  env_set \
    "PTERO_PANEL_URL=${PTERO_URL}" \
    "PTERO_CLIENT_API_KEY=${PTERO_KEY}" \
    "PTERO_SERVER_ID=${PTERO_SERVER}"
  ok "Kredensial Pterodactyl tersimpan di .env (permission 600)."
fi

if [ "$DO_TEST" -eq 1 ]; then
  KEY_LEN=${#PTERO_KEY}
  if ! printf '%s' "$PTERO_KEY" | grep -qE '^ptlc_[A-Za-z0-9]{43}$'; then
    warn "Format key tidak standar (${KEY_LEN} karakter, harus 48: 'ptlc_' + 43 huruf/angka)."
    dim "Kalau ada spasi/karakter aneh, buat key baru di panel lalu salin ulang."
  fi

  if [ "$DO_DEBUG" -eq 1 ]; then
    bold "Debug permintaan ke panel"
    node - <<'NODE'
const config = require('./config');
const base = config.pterodactyl.panelUrl.replace(/\/+$/, '');
(async () => {
  try {
    const home = await fetch(base, { redirect: 'follow' });
    const html = await home.text();
    const isPtero = /pterodactyl|csrf-token/i.test(html.slice(0, 8000));
    console.log(`  • ${base} → HTTP ${home.status}${isPtero ? ' (terdeteksi panel Pterodactyl)' : ' (BUKAN/tidak terlihat seperti Pterodactyl)'}`);
  } catch (err) {
    console.log(`  • ${base} tidak bisa diakses: ${String(err.message || err).slice(0, 140)}`);
  }
  const url = `${base}/api/client/servers/${encodeURIComponent(config.pterodactyl.serverId)}`;
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'Application/vnd.pterodactyl.v1+json',
        Authorization: `Bearer ${config.pterodactyl.clientApiKey}`,
      },
    });
    console.log(`  • GET /api/client/servers/<id> → HTTP ${res.status}`);
    for (const key of ['server', 'cf-ray', 'via', 'content-type', 'www-authenticate', 'x-request-id']) {
      const value = res.headers.get(key);
      if (value) console.log(`    ${key}: ${value}`);
    }
    const body = (await res.text()).slice(0, 300);
    console.log(`    body: ${body || '(kosong)'}`);
    console.log('    (bagikan baris ini kalau masih gagal — bisa menunjukkan key ditolak panel atau diblokir proxy)');
  } catch (err) {
    console.log(`  • Gagal request API: ${String(err.message || err).slice(0, 160)}`);
  }
})();
NODE
    echo
  fi

  bold "Uji key baru ke panel"
  if node - <<'NODE'
const ptero = require('./lib/ptero');
(async () => {
  if (!ptero.isPteroConfigured()) {
    console.error('Konfigurasi belum lengkap (URL/key/server ID).');
    process.exit(2);
  }
  const t0 = Date.now();
  const res = await ptero.getServerResources();
  const attrs = res?.attributes || {};
  const state = attrs.current_state || attrs.state || 'unknown';
  const cpu = attrs.resources?.cpu_absolute;
  console.log(`  ✓ Terhubung dalam ${Date.now() - t0} ms`);
  console.log(`  ✓ Status server : ${state}`);
  if (cpu !== undefined) console.log(`  ✓ CPU saat ini  : ${cpu}%`);
  if (attrs.resources?.memory_bytes !== undefined) {
    console.log(`  ✓ Memori        : ${Math.round(attrs.resources.memory_bytes / 1048576)} MB`);
  }
  process.exit(0);
})().catch((err) => {
  const msg = String(err.message || err);
  console.error(`  ✗ ${msg.slice(0, 200)}`);
  if (/forbidden|unauthorized\b|\.?\b403\b/i.test(msg) && !/unauthenticated/i.test(msg)) {
    if (/IP address/i.test(msg)) {
      console.error('    Key dibatasi Allowed IPs dan IP VPS bot tidak termasuk (403).');
      console.error('    Kosongkan Allowed IPs pada key, atau tambahkan IP VPS: curl -4 ifconfig.me');
    } else {
      console.error('    Key dikenali, tapi akun ini tidak punya akses ke server tersebut (403).');
      console.error('    Cek PTERO_SERVER_ID, atau minta owner menambahkan akunmu sebagai subuser server.');
    }
  } else if (/unauthenticated|\b401\b|invalid token/i.test(msg)) {
    console.error('    Key tidak dikenali panel ini (401). Biasanya karena key sudah dihapus, kedaluwarsa,');
    console.error('    panel di-reinstall, atau key dibuat di PANEL LAIN.');
    console.error('    Pastikan domain panel yang kamu buka di browser SAMA dengan:');
    console.error(`      ${require('./config').pterodactyl.panelUrl}`);
    console.error('    Lalu buat key baru DI PANEL ITU: foto profil → Account → API Credentials → Create API Key');
    console.error('    (Expires: Never/tanpa batas, Allowed IPs: kosong). Pastikan CLIENT API Key (ptlc_), bukan ptla_.');
  } else if (/ENOTFOUND|EAI_AGAIN|fetch failed|ECONNREFUSED/i.test(msg)) {
    console.error('    Panel tidak bisa dihubungi. Cek PTERO_PANEL_URL dan koneksi VPS.');
  } else if (/404/i.test(msg)) {
    console.error('    Server ID tidak ditemukan di panel. Cek PTERO_SERVER_ID.');
  } else if (/timeout|ETIMEDOUT|AbortError/i.test(msg)) {
    console.error('    Koneksi terlalu lama. Coba lagi atau cek firewall VPS.');
  }
  process.exit(1);
});
NODE
  then
    ok "Key Pterodactyl VALID dan panel bisa diakses."
  else
    warn "Uji gagal. Perbaiki sesuai petunjuk di atas, lalu ulangi:"
    dim "bash scripts/env-keys.sh ptero --test"
  fi
else
  info "Lewati uji koneksi (tambahkan --test untuk memeriksa key)."
fi

if [ "$CHANGED" -eq 0 ]; then
  dim "Restart tidak perlu karena tidak ada nilai yang berubah."
elif [ "$DO_RESTART" -eq 1 ] && command -v pm2 >/dev/null 2>&1; then
  if pm2 describe "$PM2_APP" >/dev/null 2>&1; then
    pm2 restart "$PM2_APP" --update-env >/dev/null 2>&1 \
      && ok "PM2 '$PM2_APP' direstart dengan kredensial baru." \
      || warn "PM2 gagal direstart. Jalankan: pm2 restart $PM2_APP --update-env"
  else
    warn "Proses PM2 '$PM2_APP' tidak ditemukan."
  fi
else
  [ "$DO_RESTART" -eq 0 ] && dim "Restart dilewati (--no-restart). Terapkan manual: pm2 restart $PM2_APP --update-env"
fi

cat <<TXT

Langkah cepat cek manual:
  bash scripts/env-keys.sh show                 # lihat key tersamarkan
  bash scripts/env-keys.sh ptero --test         # uji ulang koneksi panel
  Kirim .console list ke bot (Owner)             # uji command Minecraft
TXT
