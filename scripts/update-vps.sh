#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
#  update-vps.sh — update CipiSMP WhatsApp Bot di VPS dengan aman
# ═══════════════════════════════════════════════════════════════════════
#  Yang dilakukan (berurutan):
#    1. cek repo & perubahan lokal (bisa di-stash otomatis)
#    2. backup database (konsisten, via SQLite backup API) + file .env
#    3. git fetch + fast-forward ke origin/main (menolak kalau riwayat beda)
#    4. npm install --omit=dev hanya bila package.json berubah
#    5. restart PM2 (kalau ada) lalu health check panel
#    6. simpan riwayat untuk rollback satu perintah
#
#  Pemakaian:
#    bash scripts/update-vps.sh                 # update normal
#    bash scripts/update-vps.sh --dry-run       # lihat rencana, tidak mengubah apa pun
#    bash scripts/update-vps.sh --stash         # perubahan lokal di-stash dulu
#    bash scripts/update-vps.sh --no-restart    # tarik kode tanpa restart bot
#    bash scripts/update-vps.sh --no-health     # lewati health check panel
#    bash scripts/update-vps.sh --rollback      # balik ke commit sebelum update terakhir
#    bash scripts/update-vps.sh --rollback <sha># balik ke commit tertentu
#    bash scripts/update-vps.sh --rollback --restore-db          # + restore DB snapshot
#    bash scripts/update-vps.sh --rollback --restore-db /path.db # restore file tertentu
#
#  Environment opsional:
#    UPDATE_BRANCH=main      cabang tujuan (default: main)
#    PM2_APP=cipismp-wa-bot  nama proses PM2 (default: cipismp-wa-bot)
# ═══════════════════════════════════════════════════════════════════════
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BRANCH="${UPDATE_BRANCH:-main}"
PM2_APP="${PM2_APP:-cipismp-wa-bot}"

DRY_RUN=0
DO_RESTART=1
DO_HEALTH=1
DO_STASH=0
FORCE=0
ROLLBACK=0
ROLLBACK_TARGET=""
RESTORE_DB=""

LAST_DB_BACKUP=""
LAST_ENV_BACKUP=""

C_RESET=$'\033[0m'; C_INFO=$'\033[1;35m'; C_OK=$'\033[1;32m'; C_WARN=$'\033[1;33m'; C_ERR=$'\033[1;31m'; C_DIM=$'\033[2m'

log()  { printf '%s[update]%s %s\n' "$C_INFO" "$C_RESET" "$*"; }
ok()   { printf '%s[update]%s %s\n' "$C_OK" "$C_RESET" "$*"; }
warn() { printf '%s[update]%s %s\n' "$C_WARN" "$C_RESET" "$*"; }
die()  { printf '%s[update]%s %s\n' "$C_ERR" "$C_RESET" "$*" >&2; exit 1; }
dim()  { printf '%s%s%s\n' "$C_DIM" "$*" "$C_RESET"; }

usage() {
  sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 0
}

# Jalankan perintah kecuali mode dry-run
run() {
  if [ "$DRY_RUN" = 1 ]; then
    dim "  (dry-run) $*"
    return 0
  fi
  "$@"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)    DRY_RUN=1; shift ;;
    --no-restart) DO_RESTART=0; shift ;;
    --no-health)  DO_HEALTH=0; shift ;;
    --stash)      DO_STASH=1; shift ;;
    --force)      FORCE=1; shift ;;
    --rollback)
      ROLLBACK=1; shift
      if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then ROLLBACK_TARGET="$1"; shift; fi
      ;;
    --restore-db)
      RESTORE_DB="auto"; shift
      if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then RESTORE_DB="$1"; shift; fi
      ;;
    -h|--help) usage ;;
    *) die "Opsi tidak dikenal: $1 (pakai --help)" ;;
  esac
done

# ── util ───────────────────────────────────────────────────────────────
detect_panel_port() {
  local p=""
  if [ -f "$ROOT_DIR/.env" ]; then
    p="$(awk -F= '/^PANEL_PORT=/{v=$2} END{print v}' "$ROOT_DIR/.env" 2>/dev/null | tr -d '"'\'' ')"
    if [ -z "$p" ]; then
      p="$(awk -F= '/^PORT=/{v=$2} END{print v}' "$ROOT_DIR/.env" 2>/dev/null | tr -d '"'\'' ')"
    fi
  fi
  printf '%s' "${p:-3000}"
}

backup_dbs() {
  local ts="$1" dest dir="$ROOT_DIR/database" f
  local files=()
  LAST_DB_BACKUP=""
  if [ ! -d "$dir" ]; then
    warn "Folder database/ tidak ada — lewati backup DB."
    return 0
  fi
  while IFS= read -r -d '' f; do files+=("$f"); done < <(find "$dir" -maxdepth 1 -name '*.db' -print0 2>/dev/null || true)
  if [ "${#files[@]}" -eq 0 ]; then
    warn "Tidak ada file .db di database/ — lewati backup DB."
    return 0
  fi
  mkdir -p "$ROOT_DIR/backups"
  for f in "${files[@]}"; do
    dest="$ROOT_DIR/backups/pre-update-$ts-$(basename "$f")"
    if [ "$DRY_RUN" = 1 ]; then
      dim "  (dry-run) backup DB: $f -> $dest"
      LAST_DB_BACKUP="$dest"
      continue
    fi
    if command -v sqlite3 >/dev/null 2>&1; then
      sqlite3 "$f" ".backup '$dest'" || die "Backup sqlite3 gagal: $f"
    elif (cd "$ROOT_DIR" && node -e 'require.resolve("better-sqlite3")' >/dev/null 2>&1); then
      (cd "$ROOT_DIR" && node -e '
        const Database = require("better-sqlite3");
        const src = process.argv[1], dst = process.argv[2];
        const db = new Database(src, { readonly: true });
        db.backup(dst).then(() => db.close()).catch((e) => { console.error(e.message); process.exit(1); });
      ' "$f" "$dest") || die "Backup better-sqlite3 gagal: $f"
    else
      cp -a "$f" "$dest" || die "Backup (copy) gagal: $f"
      warn "sqlite3/better-sqlite3 tidak tersedia — memakai salinan mentah $f (bisa tidak konsisten bila bot sedang menulis)."
    fi
    ok "Backup DB  : $dest"
    LAST_DB_BACKUP="$dest"
  done
}

backup_env() {
  local ts="$1"
  LAST_ENV_BACKUP=""
  [ -f "$ROOT_DIR/.env" ] || return 0
  LAST_ENV_BACKUP="$ROOT_DIR/backups/pre-update-$ts.env"
  if [ "$DRY_RUN" = 1 ]; then
    dim "  (dry-run) backup .env -> $LAST_ENV_BACKUP"
    return 0
  fi
  cp -a "$ROOT_DIR/.env" "$LAST_ENV_BACKUP"
  chmod 600 "$LAST_ENV_BACKUP" 2>/dev/null || true
  ok "Backup .env: $LAST_ENV_BACKUP"
}

write_state() {
  local ts="$1" prev="$2" next="$3"
  [ "$DRY_RUN" = 1 ] && return 0
  mkdir -p "$ROOT_DIR/backups"
  cat > "$ROOT_DIR/backups/.last-update" <<EOF
TIMESTAMP=$ts
PREV_COMMIT=$prev
NEW_COMMIT=$next
DB_BACKUP=$LAST_DB_BACKUP
ENV_BACKUP=$LAST_ENV_BACKUP
EOF
}

restart_bot() {
  if [ "$DO_RESTART" = 0 ]; then
    warn "Restart dilewati (--no-restart). Jangan lupa restart manual."
    return 0
  fi
  if ! command -v pm2 >/dev/null 2>&1; then
    warn "PM2 tidak terpasang. Restart manual dari panel hosting/Pterodactyl."
    return 0
  fi
  if pm2 list 2>/dev/null | grep -q "$PM2_APP"; then
    run pm2 restart "$PM2_APP" --update-env
    run pm2 save
    ok "PM2 '$PM2_APP' direstart."
  else
    warn "Proses PM2 '$PM2_APP' tidak ditemukan. Set nama yang benar: PM2_APP=nama-proses bash scripts/update-vps.sh"
    dim "  Proses yang ada: $(pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).map(p=>p.name).join(", "))}catch{console.log("-")}})' 2>/dev/null || echo '-')"
  fi
}

health_check() {
  local port url code i path
  port="$(detect_panel_port)"
  log "Health check panel: http://127.0.0.1:${port}/healthz"
  for i in $(seq 1 12); do
    # /healthz = endpoint publik baru; /api/auth/status = fallback versi lama.
    for path in /healthz /api/auth/status; do
      url="http://127.0.0.1:${port}${path}"
      if command -v curl >/dev/null 2>&1; then
        code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$url" 2>/dev/null || true)"
      else
        code="$(node -e '
          fetch(process.argv[1], { signal: AbortSignal.timeout(3000) })
            .then((r) => { console.log(r.status); })
            .catch(() => { console.log("000"); });
        ' "$url" 2>/dev/null || echo 000)"
      fi
      if [ "$code" = "200" ]; then
        ok "Panel membalas 200 via $path (port $port)."
        return 0
      fi
    done
    sleep 2
  done
  warn "Panel tidak membalas 200 di port $port setelah 24 detik."
  dim "  Cek: pm2 logs $PM2_APP --lines 60 --nostream"
  dim "  Atau set port yang benar di .env (PANEL_PORT) / jalankan dengan --no-health"
  return 1
}

require_repo() {
  cd "$ROOT_DIR"
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "Bukan git repository: $ROOT_DIR"
  git remote get-url origin >/dev/null 2>&1 || die "Remote 'origin' tidak ditemukan di $ROOT_DIR"
}

# ── alur update ────────────────────────────────────────────────────────
update_flow() {
  require_repo
  local ts cur_full cur_short latest_full latest_short dirty pkg_changed=0 health_ok=1

  ts="$(date +%Y%m%d-%H%M%S)"
  cur_full="$(git rev-parse HEAD)"
  cur_short="$(git rev-parse --short HEAD)"

  log "Repo    : $ROOT_DIR"
  log "Cabang  : $(git rev-parse --abbrev-ref HEAD) @ $cur_short"
  log "Tujuan  : origin/$BRANCH"
  [ "$DRY_RUN" = 1 ] && warn "MODE DRY-RUN: tidak ada file yang diubah."

  # Artefak runtime yang dibuat bot saat berjalan (bukan perubahan kode).
  # Tanpa filter ini, file seperti database/bin/yt-dlp & .bot-instance.pid
  # membuat update selalu berhenti dengan pesan "Ada perubahan lokal".
  is_runtime_artifact() {
    case "$1" in
      database/bin|database/bin/*|database/.bot-instance.pid|database/*.pid|database/.*.pid) return 0 ;;
      backups/pre-update-*|backups/.last-update) return 0 ;;
      logs|logs/*|tmp|tmp/*|session|session/*) return 0 ;;
      *) return 1 ;;
    esac
  }

  local dirty_lines=()
  local ignored_runtime=0
  local line file_path
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    file_path="${line:3}"
    file_path="${file_path%\"}"
    file_path="${file_path#\"}"
    if is_runtime_artifact "$file_path"; then
      ignored_runtime=$((ignored_runtime + 1))
      continue
    fi
    dirty_lines+=("$line")
  done < <(git status --porcelain)

  if [ "$ignored_runtime" -gt 0 ]; then
    dim "  ($ignored_runtime artefak runtime diabaikan: database/bin/, *.pid, logs/, tmp/)"
  fi

  if [ "${#dirty_lines[@]}" -gt 0 ]; then
    warn "Ada perubahan lokal yang belum di-commit:"
    local shown=0
    for line in "${dirty_lines[@]}"; do
      printf '  %s\n' "$line"
      shown=$((shown + 1))
      [ "$shown" -ge 5 ] && break
    done
    if [ "$DO_STASH" = 1 ]; then
      run git stash push -u -m "update-vps-$ts"
      ok "Perubahan lokal di-stash. Pulihkan dengan: git stash list / git stash pop"
    else
      dim "  Tip: jalankan ulang dengan --stash, atau simpan manual lalu tarik kode:"
      dim "    git stash push -u -m pre-update && git merge --ff-only origin/main"
      dim "  (dipakai juga kalau repo masih versi lama yang belum mengenal artefak runtime)"
      die "Aman: batalkan, commit, atau jalankan ulang dengan --stash"
    fi
  fi

  log "Mengambil info terbaru dari origin/$BRANCH ..."
  git fetch --prune origin "$BRANCH" >/dev/null 2>&1 || die "git fetch gagal — cek koneksi/remote"
  latest_full="$(git rev-parse "origin/$BRANCH")"
  latest_short="$(git rev-parse --short "origin/$BRANCH")"

  if [ "$cur_full" = "$latest_full" ]; then
    ok "Sudah versi terbaru ($latest_short). Tidak ada yang diupdate."
    return 0
  fi

  if ! git merge-base --is-ancestor "$cur_full" "$latest_full"; then
    die "HEAD bukan leluhur origin/$BRANCH (riwayat berbeda). Selesaikan manual: git pull --rebase origin $BRANCH"
  fi

  if git diff --name-only "$cur_full" "$latest_full" | grep -qx 'package.json'; then
    pkg_changed=1
  fi

  log "Rencana update:"
  log "  commit  : $cur_short -> $latest_short"
  log "  dependency: $([ "$pkg_changed" = 1 ] && echo 'package.json berubah, npm install' || echo 'tidak berubah')"
  log "  restart : $([ "$DO_RESTART" = 1 ] && echo 'PM2 (bila ada)' || echo 'dilewati')"
  log "  health  : $([ "$DO_HEALTH" = 1 ] && echo "panel port $(detect_panel_port)" || echo 'dilewati')"

  backup_dbs "$ts"
  backup_env "$ts"

  if [ "$DRY_RUN" = 1 ]; then
    dim "  (dry-run) git merge --ff-only origin/$BRANCH"
    [ "$pkg_changed" = 1 ] && dim "  (dry-run) npm install --omit=dev --no-audit --no-fund"
    dim "  (dry-run) restart PM2 + health check"
    ok "Dry-run selesai. Tidak ada perubahan."
    return 0
  fi

  log "Menarik update (fast-forward only) ..."
  run git merge --ff-only "origin/$BRANCH"
  ok "Kode sekarang di $(git rev-parse --short HEAD)."

  if [ "$pkg_changed" = 1 ]; then
    if command -v npm >/dev/null 2>&1; then
      log "Memasang dependency ..."
      run npm install --omit=dev --no-audit --no-fund
    else
      warn "npm tidak ditemukan — lewati npm install."
    fi
  fi

  write_state "$ts" "$cur_full" "$latest_full"

  restart_bot
  if [ "$DO_HEALTH" = 1 ]; then
    health_check || health_ok=0
  fi

  printf '\n'
  [ "$health_ok" = 1 ] && ok "UPDATE SELESAI — $(git rev-parse --short HEAD)" || warn "Update selesai tapi health check gagal."
  [ -n "$LAST_DB_BACKUP" ] && log "Backup DB : $LAST_DB_BACKUP"
  [ -n "$LAST_ENV_BACKUP" ] && log "Backup .env: $LAST_ENV_BACKUP"
  log "Rollback  : bash scripts/update-vps.sh --rollback"
  [ "$health_ok" = 1 ] || exit 1
}

# ── alur rollback ──────────────────────────────────────────────────────
rollback_flow() {
  require_repo
  local state="$ROOT_DIR/backups/.last-update"
  local target="$ROLLBACK_TARGET" ts dirty db_file base health_ok=1

  ts="$(date +%Y%m%d-%H%M%S)"

  if [ -z "$target" ]; then
    [ -f "$state" ] || die "Riwayat update tidak ada ($state). Jalankan: --rollback <commit>"
    target="$(awk -F= '/^PREV_COMMIT=/{print $2}' "$state")"
    [ -n "$target" ] || die "PREV_COMMIT kosong di $state"
  fi
  git cat-file -e "$target^{commit}" 2>/dev/null || die "Commit tidak ditemukan: $target"

  if [ "$RESTORE_DB" = "auto" ]; then
    [ -f "$state" ] || die "--restore-db butuh riwayat update atau path eksplisit"
    RESTORE_DB="$(awk -F= '/^DB_BACKUP=/{print $2}' "$state")"
    [ -n "$RESTORE_DB" ] || die "Tidak ada DB_BACKUP di riwayat update"
  fi

  dirty="$(git status --porcelain | grep -vE 'backups/(pre-update-|\.last-update)' | head -5 || true)"
  if [ -n "$dirty" ] && [ "$FORCE" = 0 ]; then
    warn "Ada perubahan lokal:"
    printf '%s\n' "$dirty"
    die "Rollback akan menghapus perubahan itu. Jalankan ulang dengan --force kalau yakin."
  fi

  log "Repo    : $ROOT_DIR"
  log "Rollback: $(git rev-parse --short HEAD) -> $target"
  [ -n "$RESTORE_DB" ] && log "Restore DB: $RESTORE_DB"
  [ "$DRY_RUN" = 1 ] && warn "MODE DRY-RUN: tidak ada file yang diubah."

  backup_dbs "$ts"

  if [ "$DRY_RUN" = 1 ]; then
    dim "  (dry-run) git reset --hard $target"
    [ -n "$RESTORE_DB" ] && dim "  (dry-run) restore $RESTORE_DB -> database/"
    dim "  (dry-run) restart + health check"
    ok "Dry-run rollback selesai."
    return 0
  fi

  git reset --hard "$target" >/dev/null
  ok "Kode kembali ke $(git rev-parse --short HEAD)."

  if [ -n "$RESTORE_DB" ]; then
    [ -f "$RESTORE_DB" ] || die "File DB tidak ditemukan: $RESTORE_DB"
    base="$(basename "$RESTORE_DB" | sed -E 's/^pre-update-[0-9]{8}-[0-9]{6}-//')"
    mkdir -p "$ROOT_DIR/database"
    cp -a "$RESTORE_DB" "$ROOT_DIR/database/$base"
    rm -f "$ROOT_DIR/database/$base-wal" "$ROOT_DIR/database/$base-shm"
    ok "Database direstore: database/$base"
  fi

  restart_bot
  if [ "$DO_HEALTH" = 1 ]; then
    health_check || health_ok=0
  fi

  printf '\n'
  [ "$health_ok" = 1 ] && ok "ROLLBACK SELESAI — $(git rev-parse --short HEAD)" || warn "Rollback selesai tapi health check gagal."
  [ -n "$LAST_DB_BACKUP" ] && log "Backup kondisi sebelum rollback: $LAST_DB_BACKUP"
  [ "$health_ok" = 1 ] || exit 1
}

printf '%s✦ CipiSMP • update-vps%s\n' "$C_INFO" "$C_RESET"
if [ "$ROLLBACK" = 1 ]; then
  rollback_flow
else
  update_flow
fi
