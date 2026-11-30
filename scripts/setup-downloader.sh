#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
#  setup-downloader.sh — pasang downloader TikTok/Instagram "siap pakai"
# ═══════════════════════════════════════════════════════════════════════
#  Tanpa perlu API key apa pun. Yang dilakukan:
#   1. Backup `.env` lalu set default kualitas HD:
#        DOWNLOAD_QUALITY=hd, DOWNLOAD_MAX_HEIGHT=1080,
#        DOWNLOAD_MAX_MB=64, DOWNLOADER_TIMEOUT_MS=25000
#   2. Pastikan mesin cadangan terkuat tersedia: yt-dlp (install/upgrade)
#   3. Pastikan ffmpeg ada (agar video HD bisa digabung/di-merge)
#   4. Jalankan verifikasi offline (pemilihan HD + provider)
#   5. (opsional) tes unduh nyata: --url "<link TikTok/IG>"
#   6. Restart PM2 `cipismp-wa-bot` supaya pengaturan aktif
#
#  Contoh:
#    bash scripts/setup-downloader.sh
#    bash scripts/setup-downloader.sh --url "https://www.tiktok.com/@user/video/123"
#    bash scripts/setup-downloader.sh --no-apt --no-restart
#    bash scripts/setup-downloader.sh --dry-run
# ═══════════════════════════════════════════════════════════════════════
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
ENV_FILE="$ROOT_DIR/.env"
PM2_APP="cipismp-wa-bot"

TEST_URL=""
ALLOW_APT=1
DO_RESTART=1
DRY_RUN=0

bold() { printf '\033[1;35m%s\033[0m\n' "$*"; }
ok() { printf '\033[1;32m✦ %s\033[0m\n' "$*"; }
info() { printf '\033[1;36m• %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m⚠ %s\033[0m\n' "$*"; }
dim() { printf '\033[2m  %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

usage() {
  cat <<'TXT'
Penggunaan: bash scripts/setup-downloader.sh [opsi]

  --url <link>     Tes unduh nyata setelah pemasangan (TikTok/Instagram)
  --no-apt         Jangan pasang paket sistem (ffmpeg/curl) otomatis
  --no-restart     Jangan restart PM2
  --dry-run        Tampilkan rencana, tanpa mengubah file/sistem
  -h, --help       Bantuan
TXT
}

while [ $# -gt 0 ]; do
  case "$1" in
    --url) TEST_URL="${2:-}"; shift 2 ;;
    --no-apt) ALLOW_APT=0; shift ;;
    --no-restart) DO_RESTART=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Opsi tidak dikenal: $1 (pakai --help)" ;;
  esac
done

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 && SUDO="sudo"
fi

command -v node >/dev/null 2>&1 || die "Node.js belum terpasang. Jalankan dulu: bash install.sh"

bold "CipiSMP — pasang downloader siap pakai (tanpa API key)"
info "Repo : $ROOT_DIR"
info "Mode : ${DRY_RUN:+}$([ "$DRY_RUN" = 1 ] && echo 'DRY-RUN (tidak ada perubahan)' || echo 'pasang sungguhan')"

# ── 1. .env: default HD ────────────────────────────────────────────────
if [ ! -f "$ENV_FILE" ]; then
  if [ -f "$ROOT_DIR/.env.example" ]; then
    if [ "$DRY_RUN" = 1 ]; then
      info "DRY-RUN: .env akan dibuat dari .env.example"
    else
      cp "$ROOT_DIR/.env.example" "$ENV_FILE"
      chmod 600 "$ENV_FILE"
      warn ".env belum ada — dibuat dari .env.example. Lengkapi OWNER_NUMBERS dulu!"
    fi
  else
    die ".env dan .env.example tidak ditemukan."
  fi
fi

ENV_UPDATES=(
  "DOWNLOAD_QUALITY=hd"
  "DOWNLOAD_MAX_HEIGHT=1080"
  "DOWNLOAD_MAX_MB=64"
  "DOWNLOADER_TIMEOUT_MS=25000"
)

if [ "$DRY_RUN" = 1 ]; then
  info "DRY-RUN: nilai .env yang akan dipastikan:"
  for pair in "${ENV_UPDATES[@]}"; do dim "$pair"; done
else
  BACKUP="${ENV_FILE}.bak-dl-$(date +%Y%m%d-%H%M%S)-$$"
  cp -p "$ENV_FILE" "$BACKUP"
  chmod 600 "$BACKUP" 2>/dev/null || true
  ok "Backup .env: $(basename "$BACKUP")"

  node - "$ENV_FILE" "${ENV_UPDATES[@]}" <<'NODE'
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
  ok "Kualitas unduhan diset: HD (maks 1080p), batas file 64 MB."
fi

# ── 2. yt-dlp (mesin cadangan tanpa API key) ──────────────────────────
bold "Mesin unduh: yt-dlp"
if command -v yt-dlp >/dev/null 2>&1; then
  CURRENT_YTDLP="$(yt-dlp --version 2>/dev/null || echo '?')"
  info "yt-dlp terpasang: versi $CURRENT_YTDLP"
  if [ "$DRY_RUN" = 0 ]; then
    if command -v pip3 >/dev/null 2>&1; then
      info "Memperbarui yt-dlp (TikTok/IG sering berubah, versi baru lebih andal)..."
      $SUDO pip3 install -U --break-system-packages yt-dlp >/tmp/cipi-ytdlp.log 2>&1 \
        || pip3 install -U --user yt-dlp >>/tmp/cipi-ytdlp.log 2>&1 \
        || warn "Pembaruan otomatis gagal (bukan masalah fatal). Log: /tmp/cipi-ytdlp.log"
      ok "yt-dlp sekarang: $(yt-dlp --version 2>/dev/null || echo '?')"
    else
      warn "pip3 tidak ada — yt-dlp tidak diperbarui. Pastikan versinya cukup baru."
    fi
  fi
else
  warn "yt-dlp belum terpasang."
  if [ "$DRY_RUN" = 1 ]; then
    info "DRY-RUN: yt-dlp akan dipasang (pip3 atau binary resmi GitHub)"
  else
    INSTALLED=0
    if command -v pip3 >/dev/null 2>&1; then
      info "Memasang lewat pip3..."
      if $SUDO pip3 install -U --break-system-packages yt-dlp >/tmp/cipi-ytdlp.log 2>&1 \
        || pip3 install -U --user yt-dlp >>/tmp/cipi-ytdlp.log 2>&1; then
        INSTALLED=1
      fi
    fi
    if [ "$INSTALLED" -eq 0 ] && command -v curl >/dev/null 2>&1; then
      info "Memasang binary resmi yt-dlp ke /usr/local/bin ..."
      if $SUDO curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp \
        -o /usr/local/bin/yt-dlp 2>/tmp/cipi-ytdlp.log \
        && $SUDO chmod +x /usr/local/bin/yt-dlp; then
        INSTALLED=1
      fi
    fi
    if [ "$INSTALLED" -eq 1 ] && command -v yt-dlp >/dev/null 2>&1; then
      ok "yt-dlp terpasang: $(yt-dlp --version 2>/dev/null || echo '?')"
    else
      warn "yt-dlp gagal dipasang otomatis — bot masih bisa memakai provider API publik."
      dim "Coba manual: sudo apt install -y python3-pip && sudo pip3 install -U yt-dlp"
    fi
  fi
fi

# ── 3. ffmpeg (merge video HD) ────────────────────────────────────────
bold "Pendukung video HD: ffmpeg"
if command -v ffmpeg >/dev/null 2>&1; then
  ok "ffmpeg tersedia — video HD (video+audio terpisah) bisa digabung."
else
  warn "ffmpeg tidak ditemukan — sebagian video HD resolusi tinggi bisa gagal digabung."
  if [ "$ALLOW_APT" = 1 ] && [ "$DRY_RUN" = 0 ] && command -v apt-get >/dev/null 2>&1; then
    info "Memasang ffmpeg (mohon tunggu 1-2 menit)..."
    if $SUDO apt-get update -qq >/dev/null 2>&1 && $SUDO apt-get install -y -qq ffmpeg >/tmp/cipi-ffmpeg.log 2>&1; then
      ok "ffmpeg terpasang: $(ffmpeg -version 2>/dev/null | head -n1 | cut -d' ' -f1-3)"
    else
      warn "Pemasangan ffmpeg gagal. Log: /tmp/cipi-ffmpeg.log"
      dim "Coba manual: sudo apt install -y ffmpeg"
    fi
  else
    dim "Pasang manual bila perlu: sudo apt install -y ffmpeg"
  fi
fi

# ── 4. Verifikasi offline ─────────────────────────────────────────────
if [ "$DRY_RUN" = 1 ]; then
  info "DRY-RUN: verifikasi offline & tes unduh dilewati."
  exit 0
fi

bold "Verifikasi pemilihan HD"
if node scripts/verify-downloader.js; then
  ok "Verifikasi downloader lulus."
else
  die "Verifikasi downloader gagal — kirim output di atas untuk ditindaklanjuti."
fi

# ── 5. Tes unduh nyata (opsional) ─────────────────────────────────────
if [ -n "$TEST_URL" ]; then
  bold "Tes unduh nyata"
  info "URL: $TEST_URL"
  if node - "$TEST_URL" <<'NODE'
const url = process.argv[2];
process.env.CIPI_DISABLE_YTDLP = process.env.CIPI_DISABLE_YTDLP || '';
const api = require('./lib/api');
(async () => {
  const isIg = /instagram\.com|instagr\.am/i.test(url);
  const isTt = /tiktok\.com|douyin\.com/i.test(url);
  if (!isIg && !isTt) {
    console.error('URL bukan TikTok/Instagram.');
    process.exit(2);
  }
  const res = isIg ? await api.fetchInstagramMedia(url) : await api.fetchTikTokMedia(url);
  if (!res.ok) {
    console.error(`GAGAL: ${res.reason || 'tidak diketahui'}`);
    (res.errors || []).slice(0, 6).forEach((e) => console.error(`  - ${String(e).slice(0, 160)}`));
    process.exit(1);
  }
  console.log(`  ✓ provider : ${res.provider}`);
  console.log(`  ✓ kualitas : ${res.quality || '-'}`);
  console.log(`  ✓ tipe     : ${res.type}`);
  console.log(`  ✓ judul    : ${String(res.title || '-').slice(0, 70)}`);
  if (res.mediaUrl) console.log(`  ✓ media    : ${res.mediaUrl.slice(0, 90)}...`);
  if (Array.isArray(res.images)) console.log(`  ✓ slide    : ${res.images.length} foto`);
  process.exit(0);
})().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
});
NODE
  then
    ok "Tes unduh berhasil — downloader siap dipakai."
  else
    warn "Tes unduh gagal. Bot tetap mencoba provider lain saat dipakai di chat."
    dim "Bila semua provider publik sedang down, isi TIKTOK_API_URL/TIKTOK_API_KEY"
    dim "atau YTDLP_COOKIES_FILE (lihat README bagian 10.B)."
  fi
fi

# ── 6. Restart PM2 ────────────────────────────────────────────────────
bold "Aktifkan pengaturan"
if [ "$DO_RESTART" -eq 0 ]; then
  warn "--no-restart: restart manual nanti (pm2 restart $PM2_APP --update-env)"
elif command -v pm2 >/dev/null 2>&1; then
  if pm2 describe "$PM2_APP" >/dev/null 2>&1; then
    if pm2 restart "$PM2_APP" --update-env >/dev/null 2>&1; then
      ok "PM2 '$PM2_APP' direstart dengan pengaturan baru."
    else
      warn "PM2 gagal direstart. Jalankan: pm2 restart $PM2_APP --update-env"
    fi
  else
    warn "Proses PM2 '$PM2_APP' tidak ditemukan."
    dim "Mulai dengan: pm2 start ecosystem.config.js && pm2 save"
  fi
else
  warn "PM2 tidak ditemukan — restart bot secara manual (systemd/start.sh)."
fi

cat <<TXT

Selesai. Ringkasan:
  • Kualitas unduhan : HD (maks ${DOWNLOAD_MAX_HEIGHT:-1080}p), batas file 64 MB
  • Urutan provider  : API key kustom → Cobalt → TikWM → yt-dlp → Vreden → TiklyDown → Siputzx
  • Tanpa API key    : tetap jalan lewat provider publik + yt-dlp

Coba di WhatsApp: kirim link TikTok atau Instagram (Reels/Post) ke bot.
Caption hasil unduhan menampilkan "Kualitas: HD" bila varian HD didapat.

Bila masih gagal pada video tertentu (biasanya konten privat / butuh login):
  YTDLP_COOKIES_FILE=/root/cookies.txt   lalu isi file cookies (format Netscape)
TXT
