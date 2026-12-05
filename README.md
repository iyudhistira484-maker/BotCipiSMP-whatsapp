<p align="center">
  <img src="panel/public/assets/logo-cp-512.png" alt="Cipi Panel — monogram CP" width="120" height="120" />
</p>

# 🌸 BotCipiSMP WhatsApp — Kawaii Anime 24/7 (Minecraft & Discord Ready)

Bot WhatsApp serbaguna bertema **Kawaii Anime Pink** berbasis **Node.js (>=20)** dan **@whiskeysockets/baileys**, dirancang berjalan stabil 24 jam di **Hosting Panel (Pterodactyl)** maupun **VPS (PM2)**, serta terintegrasi dengan **Minecraft (Java + Geyser Bedrock)** dan **Discord**.

---

## ✦ Daftar Isi
1. [Persyaratan Lingkungan & Alternatif Dependensi Panel](#1-persyaratan-lingkungan--alternatif-dependensi-panel)
2. [Instalasi Cepat (Panel & VPS)](#2-instalasi-cepat-panel--vps)
3. [Konfigurasi File `.env`](#3-konfigurasi-file-env)
4. [Cara Login Pairing Code (Tanpa QR)](#4-cara-login-pairing-code-tanpa-qr)
5. [Menjalankan 24 Jam dengan PM2 atau Panel](#5-menjalankan-24-jam-dengan-pm2-atau-panel)
6. [Tombol Interaktif (`USE_BUTTONS`), Fallback & Risikonya](#6-tombol-interaktif-use_buttons-fallback--risikonya)
7. [Mode Simulasi (`DRY_RUN`)](#7-mode-simulasi-dry_run)
8. [Cara Menambah Command Baru](#8-cara-menambah-command-baru)
9. [Cara Mengganti Gambar Anime, Background & Font](#9-cara-mengganti-gambar-anime-background--font)
10. [Setup Webhook Discord & Pterodactyl API](#10-setup-webhook-discord--pterodactyl-api)
11. [Daftar Command Aktif (Fase 1 & Fase 2)](#11-daftar-command-aktif-fase-1--fase-2)

---

## 1. Persyaratan Lingkungan & Alternatif Dependensi Panel
- **Node.js**: Versi **20.0.0** atau lebih baru (direkomendasikan Node.js 20 LTS / 22 LTS).
- **Tanpa Kompilasi Manual**: Seluruh dependensi dipilih menggunakan *prebuilt binary* N-API / WebAssembly sehingga tidak membutuhkan `python3`/`g++`/`make` di panel hosting.

### ❖ Bagaimana jika `@napi-rs/canvas` atau `better-sqlite3` gagal di Panel tertentu?
Arsitektur bot ini sudah dilengkapi **Fallback Berlapis Otomatis** tanpa perlu mengubah kode:

1. **Alternatif Database (`lib/database.js`)**:
   - **Utama**: `better-sqlite3` (`13.2.0`) — memakai prebuild N-API resmi dengan mode WAL berkecepatan tinggi.
   - **Alternatif 1 (Otomatis)**: `node:sqlite` (`DatabaseSync` bawaan Node.js >= 22.5) tanpa paket tambahan.
   - **Alternatif 2 (Otomatis)**: `sql.js` (`1.13.0`, WebAssembly murni) — berjalan di **100% semua container/panel** (termasuk Alpine/musl/ARM) tanpa kompilasi native sama sekali! Kamu juga bisa memaksa driver tertentu lewat `.env`: `DB_DRIVER=sql.js` (atau memasang `sqlite3` bila dibutuhkan).
2. **Alternatif Kartu Gambar (`lib/card.js`)**:
   - **Utama**: `@napi-rs/canvas` (`1.2.0`) + `sharp` (`0.35.5`).
   - **Alternatif 1 (Otomatis)**: Jika `@napi-rs/canvas` gagal dimuat di arsitektur CPU panel kamu, `lib/card.js` otomatis merender kartu bertema pink pastel lewat **SVG Rasterizer `sharp`**.
   - **Alternatif 2 (Otomatis)**: Jika proses gambar gagal total, setiap command otomatis mengirim **pesan teks kawaii berbingkai** (bot tidak pernah crash).
3. **Pembuat Stiker Gambar, Video & Stiker Bersuara (`lib/sticker.js` — Fase 2)**:
   - Stiker foto diproses langsung oleh `sharp` + `node-webpmux` (murni JS untuk metadata EXIF WhatsApp).
   - Stiker video/GIF memakai `@ffmpeg-installer/ffmpeg` (binary statis dari npm tanpa `apt install` di panel) dan otomatis beralih ke `ffmpeg` sistem bila tersedia.
   - **Stiker bersuara** (`.stickeraudio` / `.sa`): video dipotong ke 7 detik pertama, lalu stiker animasi WebP 512px diunggah **bersama** audio Opus (OGG, mono 48 kHz) berisi suara asli video dan dikirim sebagai **satu pesan**: ikon speaker muncul di pojok stiker, ketuk untuk memutar suaranya (fitur *sound sticker* WhatsApp).
   - Detail teknis: audio ditempel ke dalam `stickerMessage.audioMessage` (field 26, `lib/wa-sound-sticker.js`). WAProto bawaan Baileys belum punya field itu, jadi `StickerMessage.encode` ditambal di runtime — penerima yang WhatsApp-nya belum mendukung tetap melihat stiker biasa.
   - Cadangan (`.sa pisah`, atau otomatis bila unggah/encode gagal): stiker dikirim lalu voice note suara aslinya di-reply ke stiker tersebut.

---

## 2. Instalasi Cepat (Panel & VPS)

### Deploy VPS baru (Ubuntu 22/24) — satu perintah

```bash
# Di VPS baru, sebagai root (atau user dengan sudo):
git clone https://github.com/iyudhistira484-maker/BotCipiSMP-whatsapp.git ~/BotCipiSMP-whatsapp
cd ~/BotCipiSMP-whatsapp

# Lihat rencananya dulu (tidak mengubah apa pun):
bash scripts/deploy-vps.sh --dry-run --owner 6285194139174

# Jalankan pemasangan sebenarnya:
bash scripts/deploy-vps.sh --owner 6285194139174
# domain panel default: bot.cipismp.my.id (pakai --domain lain, atau --no-domain)
```

Yang dikerjakan `scripts/deploy-vps.sh` (idempoten — aman diulang):

| # | Langkah |
|---|---|
| 1 | Preflight: OS Ubuntu/Debian, RAM, disk, akses sudo |
| 2 | Paket dasar: `git`, `curl`, `build-essential`, `python3`, `ufw`, `dnsutils` |
| 3 | Node.js 22 LTS (hanya bila belum ada / masih < 20) |
| 4 | PM2 global |
| 5 | Clone repo — atau *fast-forward* bila folder sudah ada (dilewati kalau ada perubahan lokal) |
| 6 | `.env`: owner, `TZ=Asia/Jakarta`, panel aktif, password + `PANEL_SESSION_SECRET` acak, `chmod 600`, placeholder `PAIRING_NUMBER` dikosongkan agar QR panel jalan |
| 7 | `install.sh` (folder runtime, yt-dlp, `npm install`) |
| 8 | `pm2 start` + `pm2 save` + `pm2 startup` (auto-start setelah reboot) |
| 9 | Panel aktif (`enable-panel.sh`) + domain HTTPS via Caddy (`enable-domain.sh`; Caddy dipasang otomatis) |
| 10 | Firewall 22/80/443, health check, `doctor:pairing`, ringkasan + catatan di `.deploy-notes.txt` (chmod 600) |

Opsi lain: `--dir`, `--branch`, `--phone`, `--port`, `--password`, `--no-domain`, `--no-firewall`, `--yes`, `--dry-run`, `--help`.

Setelah selesai: buka panel → menu **WhatsApp Pairing** → scan QR (atau minta kode 8 digit). Update berikutnya cukup `bash scripts/update-vps.sh`.

**Kalau HTTPS belum aktif** (record A belum mengarah ke VPS): panel sengaja tidak dibuka ke publik. Masuk lewat SSH tunnel dari laptop, lalu perbaiki DNS:

```bash
# di laptop
ssh -L 3000:127.0.0.1:3000 root@<IP-VPS>
# buka http://localhost:3000

# setelah record A <domain> -> <IP-VPS> aktif, di VPS:
bash scripts/enable-domain.sh bot.cipismp.my.id
```

Script tidak akan mengklaim HTTPS aktif sebelum `https://<domain>/healthz` benar-benar membalas.

### Instalasi manual (VPS yang sudah ada)

```bash
# 1. Jalankan installer otomatis (membuat folder, menyalin .env, dan memasang paket)
bash ./install.sh

# 2. Uji kesiapan seluruh modul inti (opsional namun disarankan)
npm run check
```

Jika di panel Pterodactyl kamu hanya memiliki akses tombol **Startup**, cukup isi *Startup Command* dengan:
```bash
bash ./start.sh
```

---

## 3. Konfigurasi File `.env`
Salin `.env.example` menjadi `.env`, lalu sesuaikan nilainya:
```bash
cp .env.example .env
nano .env
```

| Variabel | Contoh Nilai | Penjelasan |
|---|---|---|
| `BOT_NAME` | `CipiSMP Bot` | Nama bot yang tampil di kartu & header menu |
| `PREFIX` | `.` | Awalan pemicu command (misal `.menu`, `.profil`) |
| `PAIRING_NUMBER` | `6281234567890` | Nomor WhatsApp khusus akun bot (tanpa `+`, tanpa `-`, diawali kode negara `62`) |
| `OWNER_NUMBERS` | `6281234567890,628987654321` | Nomor WhatsApp Owner (pisahkan koma jika >1). Mengunci command `ownerOnly` |
| `USE_BUTTONS` | `true` | `true` untuk tombol interaktif, `false` untuk mode kartu + teks biasa |
| `DRY_RUN` | `false` | `true` untuk mode simulasi aman (broadcast/bridge/kontrol server tidak benar-benar dikirim) |
| `TZ` | `Asia/Jakarta` | Zona waktu wajib WIB untuk ucapan waktu, jadwal backup, & reset limit 00:00 WIB |
| `GROUP_WHITELIST_ENABLED` | `false` | Status awal mode whitelist grup. Berlaku sampai Owner memakai `.grouplist on` / `.grouplist off` (pilihan Owner disimpan di DB dan menang atas `.env`) |
| `GROUP_WHITELIST` | `120363xxx@g.us,120363yyy@g.us` | Seed grup yang diizinkan (dipisah koma). Diisi **sekali** saat instalasi; grup lama bergaya `628xxx-123456@g.us` juga diterima |

> **Keamanan**: Jangan pernah membagikan atau meng-commit file `.env`. Logger bawaan (`lib/logger.js`) juga otomatis menyensor seluruh token/API key agar tidak pernah bocor di konsol maupun `logs/error.log`.

---

## 4. Cara Login Pairing Code (Tanpa QR)
Bot ini **100% menggunakan Pairing Code** tanpa perlu scan QR:

1. Pastikan `PAIRING_NUMBER=628xxxxxxxxxx` di `.env` sudah diisi dengan nomor WhatsApp yang akan dijadikan bot.
2. Jalankan bot:
   ```bash
   npm start
   ```
   *(Atau lewat argumen langsung: `node index.js --pairing=6281234567890`)*
3. Tunggu ~3 detik hingga muncul kotak di konsol seperti berikut:
   ```text
   ╭─❖ ᴋᴏᴅᴇ ᴘᴀɪʀɪɴɢ ᴡʜᴀᴛsᴀᴘᴘ ❖
   │ ✦ ɴᴏᴍᴏʀ ʙᴏᴛ   : +6281234567890
   │ ✦ ᴋᴏᴅᴇ ᴘᴀɪʀɪɴɢ: ABCD-EFGH
   ╰────────────
   ```
4. Buka aplikasi WhatsApp di HP akun bot -> **Perangkat Tertaut (Linked Devices)** -> **Tautkan Perangkat** -> pilih **Tautkan dengan nomor telepon saja**, lalu ketik 8 karakter kode tersebut.
5. Sesi tersimpan otomatis di folder `./session` dan bot akan **auto-reconnect** sendiri bila jaringan terputus.

### Tautkan ulang lewat Cipi Panel (tanpa SSH)
Kalau nomor bot ter-logout (`401` / "pairing keputus"), tidak perlu hapus folder `session` manual. Buka panel → menu **WhatsApp Pairing**:

1. Isi nomor bot (contoh `6281234567890`).
2. Centang **reset sesi** bila bot sempat logout — folder `session` lama otomatis diarsipkan ke `session-backup-<waktu>` (maksimal 5 arsip, tidak ada yang dihapus permanen).
3. Klik **Minta Kode Pairing** → 8 karakter kode muncul di layar (bisa disalin, **tanpa tanda hubung**).
4. Di HP: WhatsApp → Perangkat Tertaut → **Tautkan perangkat** → **Tautkan dengan nomor telepon**, masukkan 8 karakter kode (tanpa tanda hubung) sebelum kedaluwarsa (~60 detik).
5. Status di panel berubah menjadi **ONLINE** dan bot langsung dipakai — tanpa restart PM2.

> **Supaya kode tidak "gagal terus":**
> - Nomor boleh diawali `0` (otomatis dikonversi pakai `PAIRING_COUNTRY_CODE`, default `62`), tapi harus nomor HP yang **aktif** di WhatsApp.
> - Kode **8 karakter tanpa tanda hubung** dan hanya berlaku **60 detik** — panel menampilkan hitungan waktu. Kalau habis, minta kode baru; jangan ketik kode lama.
> - **Jangan** minta kode berulang saat kode masih hidup: setiap kode baru otomatis menghanguskan kode lama. Sistem memakai ulang kode yang masih berlaku (klik ganda aman).
> - Auto-pairing saat start tidak akan menabrak kode dari panel, dan alasan penolakan WhatsApp (`401`, `Connection Failure`, dll) tampil di kolom *Error Terakhir* panel.
> - Kalau WhatsApp menolak menautkan, tutup dulu semua WhatsApp Web/sesi tertaut lain di HP bot, lalu ulangi dengan opsi **reset sesi**.

> **QR otomatis disiapkan:** begitu menu *WhatsApp Pairing* dibuka dan sesi memang belum tertaut, panel langsung memulai sesi pairing bersih (folder `session` lama diarsipkan) sehingga QR muncul sendiri — tidak perlu klik apa pun. Sesi bersih ini penting: kalau creds masih menyimpan `pairingCode` dari permintaan kode 8 digit, WhatsApp tidak mengirim `pair-device` dan QR tidak akan pernah muncul.
>
> **Kalau kode 8 digit terus ditolak WhatsApp, pakai QR:** di menu yang sama klik **Tampilkan QR** (centang *reset sesi* bila perlu), lalu di HP: WhatsApp → Perangkat Tertaut → Tautkan perangkat → scan QR yang muncul. QR berputar otomatis tiap ±20 detik dan panel memuat ulang sendiri. Jalur QR memakai gambar yang dibuat lokal (`qrcode`), jadi tetap jalan tanpa internet tambahan.
>
> **Sisa pairing gagal (penyebab paling sering kode ditolak):** `requestPairingCode()` di Baileys menulis `creds.me` ke folder `session` walau perangkat **belum** tertaut. Saat koneksi berikutnya (PM2 restart / `update-vps.sh`), Baileys melihat `creds.me` lalu memakai jalur **login** alih-alih **registrasi** — dan kode pairing baru selalu ditolak WhatsApp walau kodenya benar. Bot versi ini otomatis membuang sisa `me`/`pairingCode` setiap kali konek (kunci identitas tidak dihapus), jadi cukup **restart bot** lalu minta kode sekali lagi. Kalau belum yakin, buang manual: `rm -f session/creds.json`.
>
> **Diagnosa cepat di VPS**: `npm run doctor:pairing` — mengecek Node, isi folder `session`, koneksi ke `web.whatsapp.com` & GitHub, serta versi WhatsApp Web yang benar-benar dipakai (termasuk mendeteksi kasus "fetch gagal tapi dilaporkan latest").
>
> **Versi WhatsApp Web**: panel menampilkan versi yang dipakai Baileys (mis. `2.3000.1043857760 (latest)`). Kalau VPS tidak bisa mengambil versi terbaru, nilainya `(known-good)`/`(fallback)` dan WhatsApp bisa menolak pairing — set `WA_WEB_VERSION=2,3000,1043857760` (sesuai versi terbaru) di `.env` lalu restart.

> Menu ini butuh panel yang berjalan **di dalam proses bot** (PM2 `cipismp-wa-bot` / `npm start`). Kalau panel dijalankan terpisah dengan `npm run panel`, menunya menampilkan mode *standalone* dan kode pairing harus diminta dari terminal bot.

---

## 5. Menjalankan 24 Jam dengan PM2 (VPS) atau Panel

### A. Di VPS Menggunakan PM2 (`ecosystem.config.js`)
```bash
# Pasang PM2 secara global bila belum ada
npm install -g pm2

# Jalankan bot di background 24/7
npm run pm2:start

# Simpan daftar proses agar otomatis menyala saat VPS reboot
pm2 save
pm2 startup

# Cek log real-time / restart / stop
npm run pm2:logs
npm run pm2:restart
npm run pm2:stop
```

### B. Di Hosting Panel (Pterodactyl)
Gunakan `./start.sh` sebagai startup script atau `node index.js`. Script `start.sh` sudah memiliki loop auto-restart aman dengan jeda 5 detik apabila proses berhenti tak terduga.

### C. Update Bot di VPS (satu perintah)
`scripts/update-vps.sh` melakukan seluruh langkah update dengan aman: backup database + `.env`, tarik update **fast-forward saja**, pasang dependency bila `package.json` berubah, restart PM2, lalu health check panel.

```bash
bash scripts/update-vps.sh               # update normal
bash scripts/update-vps.sh --dry-run     # lihat rencana, tidak mengubah file
bash scripts/update-vps.sh --stash       # simpan perubahan lokal dulu
bash scripts/update-vps.sh --rollback    # balik ke commit sebelum update terakhir
bash scripts/update-vps.sh --rollback --restore-db   # + pulihkan snapshot database
```

Artefak runtime yang dibuat bot (`.bot-instance.pid`, `database/bin/yt-dlp`, `logs/`, `tmp/`, snapshot `backups/pre-update-*`) **tidak dianggap perubahan lokal**, jadi update tidak lagi berhenti dengan pesan "Ada perubahan lokal" hanya karena file-file tersebut. `--stash` juga menyertakan file *untracked* (`git stash push -u`).

| Opsi | Fungsi |
|---|---|
| `--dry-run` | Hanya menampilkan rencana (commit lama → baru, backup, restart) |
| `--stash` | `git stash` perubahan lokal sebelum update |
| `--no-restart` | Tarik kode tanpa restart (untuk Pterodactyl yang restart sendiri) |
| `--no-health` | Lewati health check (kalau panel memang tidak dijalankan di port itu) |
| `--rollback [sha]` | Kembali ke commit sebelumnya (atau `sha` tertentu) |
| `--restore-db [file]` | Ikut memulihkan database dari snapshot `backups/pre-update-*` |
| `--force` | Izinkan rollback meski ada perubahan lokal |

**Kalau repo masih versi lama dan update terus berhenti di "Ada perubahan lokal":**
versi lama `update-vps.sh` belum mengenal artefak runtime, sehingga `database/bin/` dan `database/.bot-instance.pid` dianggap perubahan kode — script baru (yang bisa mengabaikannya) jadi tidak pernah masuk. Lepaskan sekali secara manual:

```bash
cd ~/BotCipiSMP-whatsapp
git stash push -u -m pre-update      # simpan artefak/perubahan lokal
git merge --ff-only origin/main      # tarik kode terbaru (aman, tak menimpa)
bash scripts/update-vps.sh           # update berikutnya sudah normal
```

`git merge --ff-only` tidak pernah menimpa perubahan lokal; kalau perintah itu menolak, berarti ada commit lokal di VPS — periksa dengan `git log --oneline origin/main..HEAD`.

Catatan penting:
- Backup DB memakai **SQLite backup API** (konsisten walau bot sedang menulis), disimpan di `backups/pre-update-<waktu>-*.db`; `.env` ikut dibackup dengan mode `600`.
- Riwayat rollback disimpan di `backups/.last-update` (commit lama, commit baru, path backup DB).
- Health check membaca `PANEL_PORT` lalu `PORT` dari `.env` (default `3000`). Kalau bot tidak menjalankan panel, pakai `--no-health`.
- Tanpa PM2 (Pterodactyl), jalankan dengan `--no-restart` lalu restart dari panel hosting.
- Script menolak update bila riwayat git berbeda (bukan fast-forward) — selesaikan manual dengan `git pull --rebase origin main` lalu ulangi.

---

## 6. Tombol Interaktif (`USE_BUTTONS`), Fallback & Risikonya
Bot memakai pembungkus `lib/buttons.js` di atas paket `gifted-btns@1.0.2` dan `@whiskeysockets/baileys@7.0.0-rc14` (versi **dikunci ketat/exact** di `package.json` tanpa tanda `^` atau `~`).

- **Cara mematikan tombol**: Ubah `USE_BUTTONS=false` di `.env`, lalu restart bot.
- **Fallback Wajib**: Saat `USE_BUTTONS=false` atau pengiriman tombol gagal, bot otomatis mengirim kartu gambar beserta daftar petunjuk command teks biasa. **Semua aksi tombol selalu bisa dijalankan lewat ketikan command biasa**.
- **Keamanan Tombol**: Tombol terikat pada pengirim (`ownerJid`) sehingga orang lain di grup tidak bisa menekan tombol menu/konfirmasi milikmu, dan otomatis **kedaluwarsa setelah 5 menit**.
- **⚠️ Catatan Risiko Plugin Tombol**:
  WhatsApp Web tidak menyediakan API resmi tombol *native flow* untuk akun non-bisnis. Paket seperti `gifted-btns` menyuntikkan binary node tambahan (`biz` / `interactive` / `native_flow`). Pembaruan protokol WhatsApp sewaktu-waktu dapat membuat tombol tidak tampil di sebagian versi klien, atau meningkatkan risiko pembatasan akun jika dipakai spam massal. Karena itu versi paket dikunci di `package.json`, tersedia `USE_BUTTONS=false`, dan semua fitur tetap berjalan mulus via teks.

---

## 7. Mode Simulasi (`DRY_RUN`)
Ubah `DRY_RUN=true` di `.env` saat ingin menguji fitur sensitif di grup produksi. Saat aktif, fitur **broadcast, bridge chat, dan kontrol server Pterodactyl** hanya menampilkan pratinjau apa yang *akan* dikirim tanpa benar-benar mengeksekusinya ke server Minecraft/Discord/grup lain.

---

## 8. Cara Menambah Command Baru (3 Template Siap Pakai)
Setiap command berdiri sendiri per file di dalam `commands/<kategori>/<nama>.js` dan **dimuat otomatis** saat bot menyala (atau cukup ketik `.reload` di WhatsApp Owner tanpa perlu restart bot!).

Tersedia **3 file template siap pakai** di folder `commands/` (otomatis diabaikan loader selama masih berawalan `_`):
1. `commands/_template.js` — **Template 1**: Command dasar balasan teks kawaii berbingkai.
2. `commands/_template-buttons-card.js` — **Template 2**: Command dengan Kartu Gambar Canvas lokal + Tombol Interaktif (`sendButtons`) beserta fallback teks otomatis.
3. `commands/_template-api-limit.js` — **Template 3**: Command pemanggil API eksternal dengan kuota Limit Harian WIB (`consumeDailyLimit`) & rantai multi-fallback (`runWithApiFallback`).

Salin salah satu template ke subfolder kategori yang diinginkan, misalnya `cp commands/_template.js commands/fun/sapa.js`, lalu sesuaikan isinya:

```js
const { formatSuccess, keep } = require('../../lib/smallcaps');

module.exports = {
  name: 'sapa',
  alias: ['hi', 'halo'],
  category: 'fun',
  description: 'Menyapa bot dengan manis',
  cooldown: 4,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    await ctx.reply(
      formatSuccess('Sapaan Manis', [
        `Halo kak ${keep(ctx.pushName)} ♡ Semoga harimu menyenangkan ya!`,
      ])
    );
  },
};
```

> **Tips `smallcaps`**: Gunakan `keep(teks)` dari `lib/smallcaps.js` jika ingin menampilkan username/kode yang tidak boleh diubah ke huruf small caps. Trigger command (`.menu`), angka, `@mention`, monospace (`` `.ping` ``), dan link URL otomatis terlindungi.

---

## 9. Cara Mengganti Gambar Anime, Background & Font
Seluruh aset disimpan secara lokal di folder `assets/` (tanpa hotlink URL luar agar cepat & tahan offline):
- `assets/mascot.png` — Ilustrasi karakter anime utama di kartu Menu & Status (disarankan PNG persegi `512x512`).
- `assets/default-avatar.png` — Avatar cadangan bila user WhatsApp menyembunyikan foto profil (`320x320`).
- `assets/backgrounds/` — Berisi tema latar belakang kartu (`1080x680`): `pink-sakura.jpg`, `starlight-night.jpg`, `mint-meadow.jpg`, dan `sunset-shrine.jpg` yang terhubung langsung ke `.toko` & `.profil`.
- `assets/gacha/` — Potret ilustrasi anime lokal (`480x480`) untuk kartu Gacha & Pet Virtual (`ssr-sakura.png`, `ssr-celestia.png`, `sr-kitsune.png`, `r-clover.png`, `n-berry.png`).
- `assets/fonts/` — Berisi `DejaVuSans.ttf`, `DejaVuSans-Bold.ttf`, dan `DejaVuSansMono.ttf` yang sudah teruji mendukung seluruh karakter Small Caps Unicode (`ᴀ-ᴢ`) dan simbol `✦ ❖ ◦ ♡ ✿`.

---

## 10. Setup Integrasi AI, Downloader, Webhook Discord & Pterodactyl API

### A. Multi-Provider AI (`.ai`)
Atur di `.env`:
- `AI_PROVIDER=gemini` (mendukung `gemini`, `openai`, `groq`, atau `openrouter`)
- `AI_API_KEY=...` (kunci API resmi provider pilihanmu)
- `AI_MODEL=gemini-2.0-flash` (atau `llama-3.3-70b-versatile` untuk Groq, `gpt-4o-mini` untuk OpenAI/OpenRouter)
- `AI_BASE_URL=` *(opsional bila menggunakan endpoint kustom yang kompatibel dengan OpenAI)*

### B. Downloader Multi-API, Kualitas HD & API Key Sendiri (`.tiktok`, `.ig`, `.yt`, `.dl`)
- Secara bawaan, bot memakai **rantai fallback antar API publik** otomatis sehingga bila satu API sedang penuh/down, bot langsung berpindah ke API cadangan berikutnya tanpa error.
- Bila kamu memiliki instance **Cobalt** sendiri untuk stabilitas maksimal, isi `COBALT_API_URL=https://cobalt.domainkamu.com` (dan `DOWNLOADER_API_KEY=` bila memakai proteksi kunci) di `.env`.

**Kualitas HD (default aktif):**

| Variabel `.env` | Default | Fungsi |
|---|---|---|
| `DOWNLOAD_QUALITY` | `hd` | `hd` = prioritaskan varian HD/tanpa watermark HD; `sd` = file terkecil |
| `DOWNLOAD_MAX_HEIGHT` | `1080` | Batas resolusi tertinggi yang diambil (mis. `720`, `1080`, `2160`) |
| `DOWNLOAD_MAX_MB` | `64` | Batas ukuran file unduhan (video HD lebih besar dari SD) |

Pemilihan media tidak lagi asal ambil kandidat pertama:
- **TikTok** — `hdplay` (HD tanpa watermark) dipilih sebelum `play` (SD) dan `wmplay` (ber-watermark); TikWM diminta `hd=1`; yt-dlp memakai `-S res:1080`.
- **Instagram** — semua kandidat (reel/carousel) diskor: resolusi tertinggi menang, thumbnail/cover diabaikan, versi ber-watermark dihindari.
- **Cobalt** — request menyertakan `videoQuality: 1080`.

**Pakai API key / endpoint sendiri (opsional, dicoba paling awal):**

```env
TIKTOK_API_URL=https://api.providerkamu.com/tiktok
TIKTOK_API_KEY=xxxxxxxxxxxxxxxx
IG_API_URL=https://api.providerkamu.com/ig
IG_API_KEY=yyyyyyyyyyyyyyyy
```

Bot menambahkan `?url=<link>` dan `apikey=<key>` otomatis, atau memakai placeholder `{url}` / `{key}` bila URL-mu sudah memuatnya — contoh: `https://api.providerkamu.com/tiktok?u={url}&token={key}`. Skema JSON apa pun diterima: bot memindai seluruh respons dan memilih media terbaik (HD lebih dulu).

Urutan provider: **API key kustom → Cobalt → TikWM → yt-dlp → Vreden → TiklyDown → Siputzx** (TikTok); **API key kustom → Cobalt → yt-dlp → Vreden → RyzenDesu → Siputzx → Agatz** (Instagram).

#### Pasang siap pakai (satu perintah, tanpa API key)

```bash
bash scripts/setup-downloader.sh
# dengan tes unduh nyata:
bash scripts/setup-downloader.sh --url "https://www.tiktok.com/@user/video/123"
```

Script ini:
1. mem-backup `.env` lalu memastikan `DOWNLOAD_QUALITY=hd`, `DOWNLOAD_MAX_HEIGHT=1080`, `DOWNLOAD_MAX_MB=64`, `DOWNLOADER_TIMEOUT_MS=25000`,
2. memasang / memperbarui **yt-dlp** (pip3, atau binary resmi GitHub) — mesin cadangan paling andal tanpa API key,
3. memasang **ffmpeg** (agar video HD yang audio+video-nya terpisah bisa digabung),
4. menjalankan verifikasi offline (`verify-downloader.js`),
5. opsional tes unduh nyata via `--url`, menampilkan provider & kualitas yang didapat,
6. merestart PM2 `cipismp-wa-bot` (`--update-env`).

Opsi: `--no-apt` (jangan pasang paket sistem), `--no-restart`, `--dry-run`.

Cek konfigurasi & pemilihan HD tanpa internet:

```bash
npm run verify:downloader
```

Bila ada video tertentu yang tetap gagal (konten butuh login), isi `YTDLP_COOKIES_FILE=/root/cookies.txt` dengan file cookies format Netscape (dari ekstensi browser "Get cookies.txt").

#### `.env` bersih tanpa komentar & ganti API key Pterodactyl

Semua lewat satu script (backup otomatis, permission `600`, key selalu disamarkan saat ditampilkan):

```bash
bash scripts/env-keys.sh clean     # hapus komentar (#), baris kosong, dan kunci ganda
bash scripts/env-keys.sh edit      # edit .env pakai nano (Ctrl+O simpan, Ctrl+X keluar, Ctrl+W cari)
bash scripts/env-keys.sh show      # lihat nilai penting, key jadi ptlc•••4a
```

Ganti kredensial Pterodactyl (Client API Key, bukan Application key):

```bash
# interaktif — ditanya URL, Server ID, lalu key (ketikan tidak terlihat)
bash scripts/env-keys.sh ptero

# langsung + uji koneksi ke panel
bash scripts/env-keys.sh ptero --key ptlc_xxxxxxxx --server 3f1c9a7b --test
```

- `PTERO_PANEL_URL` → alamat panel, contoh `https://panel.cipismp.my.id` (tanpa garis miring di akhir).
- `PTERO_CLIENT_API_KEY` → panel **Account → API Credentials → Create** (diawali `ptlc_`; `ptla_` ditolak karena itu Application key).
- `PTERO_SERVER_ID` → 8 karakter pada URL panel `.../server/3f1c9a7b`.
- `--test` memanggil `getServerResources()`: menampilkan status server, CPU, dan RAM; kalau gagal, pesan errornya menjelaskan penyebab (401/403 = key salah jenis, 404 = Server ID salah, DNS = URL/ jaringan).
- Setelah tersimpan, PM2 `cipismp-wa-bot` direstart `--update-env` (lewati dengan `--no-restart`).

Ganti alamat server Minecraft (Java & Bedrock boleh beda domain):

```bash
bash scripts/env-keys.sh mc --java cipismp.my.id --bedrock bedrock.cipismp.my.id
# hasil: MC_HOST=cipismp.my.id  MC_BEDROCK_HOST=bedrock.cipismp.my.id
```

`ptero --test` tanpa flag tidak menanyakan apa pun — langsung menguji key yang tersimpan. Tambahkan `--debug` untuk melihat status HTTP, header (`server`, `cf-ray`, `www-authenticate`), dan body balasan panel — berguna saat 401 terus muncul. Client key Pterodactyl yang benar selalu **48 karakter**: `ptlc_` + 43 huruf/angka; panjang lain berarti terpotong saat disalin. Saat interaktif, cukup tekan **Enter** untuk mempertahankan URL/Server ID, lalu tempel key baru pada pertanyaan ketiga (ketikan tidak terlihat).

Kalau panel menjawab **401 Unauthenticated**: buat key baru, dan kalau key lama memakai batasan **Allowed IPs**, kosongkan daftar itu atau tambahkan IP VPS bot. **403** berarti key benar tapi akun tidak punya akses ke server tersebut (cek Server ID / subuser).

Tanpa flag = mode interaktif (nilai sekarang jadi default, Enter untuk mempertahankan). Kalau flag dikirim, pertanyaan dilewati. Alamat yang ditempel lengkap dengan `https://` atau `/` di belakang otomatis dibersihkan, dan port yang tidak valid (mis. `MC_PORT=-`) otomatis dikembalikan ke default `25565` / `19132` dengan peringatan — bukan menggagalkan perintah.

Ganti & uji RCON (jalur cadangan saat Pterodactyl API tidak bisa dipakai):

```bash
bash scripts/env-keys.sh rcon --discover                     # cari server MC (volume Wings / container Docker) + IP/port/password
bash scripts/env-keys.sh rcon --host 172.18.0.5 --port 25575 --password 'rahasia' --test
bash scripts/env-keys.sh rcon --from-panel                     # baca server.properties + IP node via Pterodactyl API
```

- `.bcall`, `.ya`, dan `.console` memakai **Pterodactyl API dulu**, RCON hanya cadangan — jadi kalau Pterodactyl `Unauthenticated`, RCON harus benar agar pesan tetap sampai.
- Urutan cek: `enable-rcon=true` → `rcon.port` → `rcon.password` di `server.properties`, lalu server **direstart**.
- Di Pterodactyl, port RCON tidak otomatis diekspos ke host: pakai **IP container** (`--discover` menampilkan), atau alokasikan port tambahan di panel lalu sesuaikan `rcon.port`.
- `--from-panel` (butuh Client API Key valid) membaca `/server.properties` lewat Files API, menampilkan IP node dari alokasi port, lalu mengecek apakah RCON terbuka — praktis kalau server MC ada di node Pterodactyl lain yang tidak bisa diakses lewat Docker/disk VPS bot.
- `--discover` membaca `server.properties` langsung dari **volume Wings** (`/var/lib/pterodactyl/volumes/*/server.properties`, bisa diarahkan lewat `PTERO_VOLUMES_DIR`) dan dari container Docker (`docker exec`), lalu mengecek apakah port RCON benar-benar menerima koneksi. Kalau server MC ada di node lain, script memberi dua pilihan: perbaiki Client API Key, atau alokasikan port RCON di panel.
- `--test` melakukan login RCON sungguhan + command `list`; kalau gagal, pesannya menyebut penyebabnya (port tertutup, password salah, atau password kosong).
- Nilai yang mengandung `#`, spasi, atau tanda kutip ditulis otomatis dalam tanda kutip agar tidak terpotong `dotenv`.

**Variabel lingkungan warisan**: PM2 dan terminal Cipi Panel mewariskan environment proses ke perintah yang dijalankan di dalamnya. Untuk kredensial server (`PTERO_*`, `RCON_*`, `MC_HOST`/`MC_PORT`/`MC_BEDROCK_HOST`/`MC_BEDROCK_PORT`), `.env` **selalu menang** — jadi mengubah `.env` + `pm2 restart --update-env` selalu cukup, walau shell/PM2 masih menyimpan nilai lama. `env-keys.sh` memperingatkan bila mendeteksi perbedaan.

**Kunci ganda** (`PTERO_PANEL_URL` muncul dua kali) berbahaya: `dotenv` memakai nilai **terakhir**, sedangkan mata manusia melihat yang **pertama**. `clean` merapikannya — nilai terakhir dipertahankan, duplikat dibuang. `show`/`ptero`/`mc`/`rcon` juga memperingatkan bila ada kunci ganda.

Opsi lain: `clean --dry-run` (hitung saja), `ptero --dry-run` / `mc --dry-run` (lihat yang akan ditulis), `ptero --test` tanpa `--key` (menguji key yang sudah tersimpan).

### C. Webhook & Bot Discord 2 Arah (`.bcdc`, `.bcall`, Bridge)
1. Buka **Server Settings > Integrations > Webhooks > New Webhook** di server Discord kamu.
2. Pilih channel pengumuman, klik **Copy Webhook URL**, lalu tempel ke `DISCORD_WEBHOOK_URL=` di `.env`. Pengumuman akan dikirim otomatis sebagai **Embed Pink (`#FF5C97`)** lengkap dengan thumbnail maskot anime lokal (`assets/mascot.png`) serta proteksi anti-`@everyone`/`@here`.
3. Untuk **Bridge Chat 2 Arah (`WA <-> Minecraft <-> Discord`)** & tiket: buat aplikasi di [Discord Developer Portal](https://discord.com/developers/applications), aktifkan **Message Content Intent** pada menu **Bot**, salin token ke `DISCORD_BOT_TOKEN=`, lalu isi ID channel pada `DISCORD_BRIDGE_CHANNEL_ID`, `DISCORD_STATUS_CHANNEL_ID`, dan `DISCORD_TICKET_CHANNEL_ID`.

### D. Pterodactyl Client API, WebSocket Wings, Fallback RCON & Geyser
1. Masuk ke Panel Pterodactyl kamu -> klik profil akun di kanan atas -> tab **API Credentials**.
2. Buat Client API Key baru (format `ptlc_...`), lalu isi di `.env`:
   - `PTERO_PANEL_URL=https://panel.domainkamu.com` (tanpa garis miring di akhir)
   - `PTERO_CLIENT_API_KEY=ptlc_xxxxxxxxxxxxxxxx`
   - `PTERO_SERVER_ID=abcd1234` (8 karakter ID pendek server dari URL panel `/server/abcd1234`)
3. Bot otomatis tersambung ke **WebSocket Pterodactyl Wings** (lengkap dengan pembaruan token otomatis & *auto-reconnect*) untuk membaca chat in-game real-time, notifikasi pemain Join/Leave, perubahan status server Online/Offline, dan verifikasi kode `.link`.
4. **Fallback RCON Otomatis**: Isi `RCON_HOST`, `RCON_PORT`, dan `RCON_PASSWORD` di `.env` agar bila Pterodactyl API sedang gangguan, eksekusi command/pengumuman otomatis berpindah ke protokol TCP Source RCON. Cara tercepat: `bash scripts/env-keys.sh rcon --discover` lalu `bash scripts/env-keys.sh rcon --host <ip> --port <port> --password '<pass>' --test`.
5. **GeyserMC (Bedrock)**: Atur awalan nama pemain Bedrock di `MC_BEDROCK_PREFIX=.` (default titik `.`). Sistem `.link` mendukung penuh pemain Java (`NamaJava`) maupun Bedrock (`.NamaBedrock` atau Gamertag berspasi `.Nama Bedrock`) melalui verifikasi chat in-game `CP-XXXXXX` ataupun PIN bisikan `/tell` (`.link verif <PIN>`).
6. **Privasi Bridge**: Aktifkan grup WA sebagai jembatan lewat `.bridge on` di dalam grup (atau isi `WA_BRIDGE_GROUP_JIDS` di `.env`). Saat diaktifkan, bot otomatis menampilkan **Pemberitahuan Privasi** kepada anggota grup dan **tidak pernah menyimpan isi percakapan bridge ke dalam database**.
7. **Alamat Java & Bedrock Terpisah**: `MC_HOST=cipismp.my.id` untuk Java Edition dan `MC_BEDROCK_HOST=bedrock.cipismp.my.id` untuk Bedrock/Geyser (port: `MC_PORT`, `MC_BEDROCK_PORT`). Keduanya tampil di `.server` / `.ip`, kartu status, notifikasi server online, dan `.owner`. Ubah cepat lewat `bash scripts/env-keys.sh mc`.
8. **Mode Uji Aman (`DRY_RUN=true`)**: Aktifkan `DRY_RUN=true` di `.env` saat ingin mengetes alur broadcast, bridge, `.tukar`, dan kontrol server (`.start`/`.stop`/`.restart`/`.backup`/`.console`) tanpa mengeksekusi aksi nyata ke produksi.

### E. Sistem Tiket 2 Arah Discord, Giveaway, Event Cron WIB & Quest Harian (Fase 5)
1. **Tiket Tersinkron Discord (`.lapor` & `.tiket`)**: Isi `DISCORD_TICKET_CHANNEL_ID` (dan opsional `DISCORD_ADMIN_ROLE_ID`) di `.env`. Setiap laporan `.lapor` otomatis membuat Embed & Thread diskusi khusus di Discord. Admin Discord cukup membalas langsung di dalam Thread tersebut (atau mengetik `!balas TKT-XXXX <pesan>` / `!tutup TKT-XXXX <solusi>`), dan balasan akan langsung terkirim ke WhatsApp pelapor!
2. **Event Terjadwal WIB (`.event`)**: Mendukung jadwal sekali jalan (`2026-11-28 19:30`), harian (`harian 19:00`), mingguan (`mingguan sabtu 20:00`), maupun ekspresi `node-cron` dengan zona waktu `Asia/Jakarta` (WIB).
3. **Giveaway & 3 Misi Harian (`.giveaway`, `.ikut`, `.quest`, `.topserver`)**: Undian giveaway berjalan otomatis sesuai durasi (tetap aman meski bot restart), sedangkan 3 misi harian acak per user otomatis direset pukul `00:00 WIB` lengkap dengan bonus sapu bersih `3/3`.

### F. Gacha Waifu, Pet Virtual, Toko Profil, Ulang Tahun WIB & Hiburan (Fase 6)
1. **Gacha Karakter & Starlight Shards (`.gacha`, `.koleksi`)**: Mendukung `1x Pull` maupun `10x Multi-Pull` (diskon 10% + jaminan minimal 1 karakter `SR+`) serta **Pity SSR di pull ke-50**. Karakter duplikat otomatis berubah menjadi **Starlight Shards** yang dapat ditukarkan langsung menjadi karakter `SR`/`SSR` pilihan lewat `.gacha tukar <id>`.
2. **Pet Virtual & Toko Kustomisasi Profil (`.pet`, `.toko`)**: Adopsi 5 spesies peliharaan (`neko`, `kitsune`, `usagi`, `slime`, `dragon`) lengkap dengan kartu Canvas status kenyang/ceria/energi. Di `.toko`, member dapat membeli & memasang **Background**, **Bingkai**, dan **Gelar Kustom** yang langsung memperbarui kartu `.profil`!
3. **Pengingat Ulang Tahun Otomatis (`.ultah`)**: Setiap hari pukul `08:05 WIB`, bot otomatis memeriksa warga yang berulang tahun, memberikan kado `+1.000 Sakura Coin` & `+150 XP`, serta mengirim ucapan selamat di grup.
4. **Game Hiburan Interaktif (`.kuis`, `.tebakgambar`, `.ramalan`, `.quotes`, `.suit`, `.slot`, `.duel`, `.tebakkata`, `.turnamen`)**: Sesi `.kuis`, `.tebakgambar` (kartu visual Canvas) dan jawaban `.duel`/`.tebakkata` dapat dijawab langsung di chat tanpa prefix. `.duel` memakai escrow koin dua arah, sedangkan `.turnamen` membagi pot ke juara tebak kata.

### G. Manajemen Owner Lengkap, Sakura VIP & Sandbox `.eval` Aman (Fase 7)
1. **Kontrol Akses & Maintenance (`.ban`, `.unban`, `.banlist`, `.self`, `.public`, `.maintenance`)**: Owner dapat membatasi user bermasalah (akun Owner terlindungi anti-ban), mengubah bot ke Mode Self (hening terhadap non-Owner), atau mengaktifkan Mode Maintenance dengan pesan pemberitahuan kustom.
2. **Manajemen Sakura VIP Berdurasi (`.addprem`, `.delprem`, `.listprem`, `.vip`)**: Mendukung satuan waktu fleksibel (`12h`, `7d`, `30d`, `1bulan`, `1tahun`, `permanen`). Penambahan durasi pada member VIP aktif otomatis **memperpanjang** sisa waktu sebelumnya!
3. **Hot-Reload Command vs Restart Proses (`.reload` & `.restartbot`)**: Ketik `.reload` untuk memperbarui seluruh file di `commands/` tanpa memutus koneksi WhatsApp, atau `.restartbot` untuk membuat snapshot backup SQLite `pre-restart` lalu me-restart penuh proses Node.js melalui PM2/Panel. *(Catatan: `.restart` tetap khusus me-restart server Minecraft Pterodactyl, sedangkan `.restartbot` me-restart proses bot WhatsApp.)*
4. **Sandbox `.eval` Terkontrol & Panel `.logs`**: Demi keamanan tingkat produksi, `.eval` **mati secara bawaan** (`ENABLE_OWNER_EVAL=false` di `.env`). Saat diaktifkan Owner untuk debugging, kode dieksekusi di dalam `node:vm` terisolasi berbatas waktu (`3s`), tanpa akses `child_process`/hapus file, database dikunci mode baca (`SELECT`), seluruh kunci API/password otomatis disensor (`[REDACTED]`), dan setiap eksekusi tercatat permanen di `.logs`.

### H. Gelombang 3 — Otomasi Operasional & Keamanan (Watchdog, 2FA, Anti-Scam, SLA Tiket)

| Variabel `.env` | Default | Penjelasan |
|---|---|---|
| `MC_WATCHDOG_ENABLED` | `true` | Pemantau server Minecraft tiap 60 detik |
| `MC_WATCHDOG_INTERVAL_MS` | `60000` | Interval probe (minimum 30 detik) |
| `MC_WATCHDOG_MEM_PCT` | `90` | Ambang peringatan RAM server (%) |
| `MC_WATCHDOG_AUTO_RESTART` | `true` | Kirim `restart` otomatis saat server terdeteksi mati |
| `MC_WATCHDOG_RESTART_COOLDOWN_MS` | `600000` | Jeda minimum antar auto-restart (10 menit) |
| `ANTISCAM_ENABLED` | `true` | Pemindai tautan penipuan pada Antilink grup |
| `ANTISCAM_RESOLVE` | `true` | Buka shortlink (bit.ly/tinyurl/s.id/...) lalu periksa hasil akhirnya |
| `ANTISCAM_BLOCKED_HOSTS` | *(kosong)* | Domain tambahan yang diblokir, pisahkan koma |
| `TICKET_SLA_HOURS` | `24` | Batas waktu respons sebelum tiket dieskalasi ke Owner |
| `TICKET_AUTOCLOSE_HOURS` | `72` | Tiket mangkrak (sudah direspons) ditutup otomatis |
| `TICKET_RATING_ENABLED` | `true` | Minta rating ⭐1–5 setelah tiket ditutup |
| `WEEKLY_REPORT_ENABLED` | `true` | Kirim raport mingguan otomatis |
| `WEEKLY_REPORT_CRON` | `0 8 * * 1` | Jadwal raport (Senin 08:00 WIB) |
| `PANEL_2FA_REQUIRED` | `false` | `true` = panel menolak login bila 2FA belum diaktifkan |

1. **Auto-whitelist setelah `.link`**: begitu PIN 6 digit diverifikasi, bot langsung mengirim `whitelist add` + `whitelist reload` lewat RCON/Pterodactyl. `.unlink` otomatis mencabutnya kembali. Kelola massal dengan `.whitelist status` / `.whitelist sync` / `.whitelist cek <nomor>` (Owner) atau tombol di panel.
2. **Watchdog server + alert**: server mati / tidak merespons 2 probe berturut-turut / RAM tembus ambang akan dicatat sebagai insiden, di-auto-restart (dengan cooldown), lalu dilaporkan ke WhatsApp Owner. Riwayat insiden tampil di panel (*Runtime → Server Incident Log*).
3. **Anti-scam link scanner**: selain regex antilink biasa, kini tautan diperiksa keberadaan shortlink, IP literal, punycode, TLD murah, serta kata kunci judi/phishing — shortlink dibuka dulu (maks 5 redirect) agar tujuan akhirnya ikut dinilai.
4. **2FA TOTP panel**: aktifkan dari *Security & 2FA* (secret base32 + verifikasi 6 digit). Token sesi membawa `jti` + epoch sehingga setiap device tercatat dan bisa dicabut satu-satu atau lewat **Logout All Devices**.
5. **SLA + rating tiket**: `sla_due_at` diisi saat tiket dibuat, tiket tanpa respons > SLA otomatis dieskalasi (`.tiket` tetap sama), tiket mangkrak ditutup otomatis, dan pelapor menilai lewat `.tiket nilai <no> 5`.
6. **Audit trail terminal**: setiap perintah `.sh` / `$` / panel terminal (HTTP exec maupun PTY per baris) dicatat di kategori `terminal` (command disensor `redactSecrets`) dan tampil di *Security & 2FA → VPS Terminal Audit Trail* maupun filter Audit Ledger.
7. **Backup otomatis + restore 1 klik**: snapshot harian 00:05 WIB (retensi 7) sudah aktif; kini ada tombol **Restore** per file di *Storage* — wajib konfirmasi, membuat backup `pre-restore`, mengganti DB secara atomik, lalu memuat ulang bot.
8. **Raport mingguan**: ringkasan member, ekonomi, quest, tiket + rating, status whitelist/insiden, dan backup dikirim ke Owner tiap Senin 08:00 WIB; bisa dipicu manual dari panel (*Runtime → Weekly Report → Send Now*).

### I. Gelombang 4 — Moderasi, Auto-Responder, Ekonomi Komunitas & Observability

| Variabel `.env` | Default | Penjelasan |
|---|---|---|
| `WARN_MUTE_THRESHOLD` | `3` | Jumlah warn sebelum member otomatis di-mute |
| `WARN_MUTE_HOURS` | `6` | Durasi mute otomatis (jam) |
| `WARN_KICK_THRESHOLD` | `0` | `>0` = **kick otomatis** setelah N warn (0 = hanya mute). Bot wajib Admin grup; bila kick gagal → dialihkan ke mute, dan Owner/admin grup tidak pernah dikick otomatis. |
| `WARN_EXPIRY_DAYS` | `30` | Warn lama otomatis kedaluwarsa |
| `RAID_GUARD_ENABLED` | `true` | Deteksi lonjakan member join |
| `RAID_JOIN_THRESHOLD` | `8` | Jumlah join pemicu anti-raid |
| `RAID_WINDOW_SEC` | `90` | Jendela waktu penghitungan join |
| `RAID_AUTO_KICK` | `false` | `true` = keluarkan otomatis peserta raid |
| `SPAM_WINDOW_MS` | `6000` | Jendela waktu hitung banjir pesan (ms) |
| `SPAM_MAX_MESSAGES` | `10` | Maks pesan non-command dalam jendela sebelum dianggap spam |
| `SPAM_DUPLICATE_MAX` | `5` | Maks pesan panjang identik beruntun |
| `WARN_COOLDOWN_MS` | `15000` | Jeda minimal antar-warn untuk pelaku yang sama (anti warn-spam) |
| `ANTISPAM_WARN` | `true` | `true` = pelanggaran spam masuk sistem warn (ikut mute/kick). `false` = hanya hapus pesan |
| `FAQ_ENABLED` | `true` | Auto-responder FAQ grup |
| `FAQ_COOLDOWN_MS` | `60000` | Jeda minimal balasan FAQ per user per grup |
| `VOUCHER_ENABLED` | `true` | Izinkan penukaran voucher |
| `VOUCHER_MAX_COINS` | `100000` | Batas maksimal koin per voucher |
| `REFERRAL_ENABLED` | `true` | Program undang teman |
| `REFERRAL_INVITER_BONUS` | `1500` | Bonus koin pengundang |
| `REFERRAL_INVITED_BONUS` | `750` | Bonus koin pemakai kode |
| `REFERRAL_NEW_ACCOUNT_DAYS` | `7` | Kode hanya untuk akun baru |
| `COMMAND_STATS_ENABLED` | `true` | Pencatatan statistik command harian (WIB) |
| `BACKUP_CLOUD_ENABLED` | `false` | Upload backup ke cloud via rclone |
| `BACKUP_CLOUD_REMOTE` | *(kosong)* | Contoh: `gdrive:CipiSMP-Backup` |
| `RCLONE_BIN` | `rclone` | Path binary rclone di VPS |

1. **Anti-spam nyata (terintegrasi warn)**: pesan beruntun (>10 pesan/6 detik) atau teks identik (>5x) dari member non-admin **dihapus** dan dicatat sebagai **warn**, sehingga ambang mute/kick ikut berlaku — dengan *debounce* `WARN_COOLDOWN_MS` agar 30 pesan beruntun tidak menghasilkan 30 warn. Bisa dilunakkan lewat `ANTISPAM_WARN=false` (hapus pesan saja). Diaktifkan per grup: `.antispam on`.
2. **Warn bertingkat + auto-mute**: `.warn @member alasan` mencatat peringatan; saat ambang tercapai member otomatis di-mute dan **semua pesannya dihapus bot** (admin & Owner kebal). `.warnlist` melihat daftar, `.unwarn` mencabut. Warn kedaluwarsa otomatis & dibersihkan tiap 6 jam.
3. **Anti-raid join guard**: bila ≥8 akun masuk dalam 90 detik, bot mencatat insiden, mengirim alert ke Owner, dan (opsional) mengeluarkan akun tersebut. Riwayatnya tampil di panel *Security & 2FA → Anti-Raid Guard Events*.
4. **Auto-responder FAQ**: admin menyimpan `.faq tambah ip server, alamat server | play.cipismp.id`. Bot menjawab otomatis saat kata kunci muncul (1x per user per menit, tanpa membajak pesan command). `.faq daftar` / `.faq hapus <id>` / `.faq statistik`.
5. **Voucher Sakura Coin**: Owner membuat `.voucher buat 1000 20 48 promo` (koin, kuota, jam opsional), member menukar `.redeem CP-XXXXXX`. Kuota, masa berlaku, dan klaim ganda divalidasi ketat.
6. **Referral / undang teman**: `.ajak` memberi kode unik 6 karakter; teman baru memakai `.pakai <kode>` → dua pihak dapat bonus. `.ajak top` menampilkan pengundang terbanyak.
7. **Statistik command + halaman publik `/status`**: setiap command sukses dicatat per hari WIB; panel menampilkan grafik 14 hari & Top Command, sedangkan `/status` bisa dibagikan ke member tanpa login (uptime, member, akun MC, insiden, backup, grafik pemakaian).
8. **Cloud backup (Google Drive)**: dengan `BACKUP_CLOUD_ENABLED=true` dan `rclone` terpasang (`rclone config` → remote `gdrive`), setiap snapshot harian ikut diunggah ke `BACKUP_CLOUD_REMOTE`. Tombol **Upload Backup Terbaru** dan riwayat upload ada di panel *Storage*.
9. **`.doctor` diagnostik**: 11 pemeriksaan (integritas SQLite, ukuran WAL, sisa disk, kesegaran backup, cloud, sesi WA, Pterodactyl, RCON, watchdog, 2FA, registry command) dengan status OK/peringatan/gagal — juga tersedia sebagai kartu *Health Check* di panel *Runtime*.

10. **Eskalasi hukuman bertingkat: warn → mute → kick**: `lib/sanctions.js` menjadi satu-satunya eksekutor sanksi, dipakai oleh `.warn` maupun filter kata kasar. Saat ambang `WARN_KICK_THRESHOLD` tercapai, member **benar-benar dikeluarkan** dari grup (`groupParticipantsUpdate` → `remove`) dan kejadiannya dicatat (`member_auto_kicked`). Pengaman: Owner tidak pernah dikick, admin/superadmin grup tidak dikick otomatis (dialihkan ke mute), dan bila kick gagal — mis. bot belum Admin grup — member otomatis **dimute** (`auto_kick_failed_fallback_mute`) supaya tidak lolos tanpa hukuman.

#### Verifikasi otomatis: command khusus Owner & sanksi pelanggaran

```bash
npm run verify:owner        # = node scripts/verify-owner-sanctions.js
```

Script ini membuktikan dua hal dengan bukti (bukan asumsi), memakai **database sementara** di `/tmp` sehingga DB bot tidak tersentuh — total **27 pemeriksaan**:

1. **Proteksi command owner** — 7 pemeriksaan:
   - semua file di `commands/owner/` wajib `ownerOnly: true` (33 command),
   - command sensitif (`sh`, `eval`, `restartbot`, `ban`, `addprem`, `bc`, `vps`, `lockdown`, …) wajib owner-only,
   - tidak ada nama/alias yang bertabrakan sehingga command owner bisa dipanggil lewat jalan lain,
   - gerbang `if (cmd.ownerOnly && !senderIsOwner)` **benar-benar dieksekusi sebelum handler**,
   - shortcut `$ perintah` (shell) hanya untuk owner; non-owner diabaikan,
   - lockdown, maintenance, dan ban tidak bisa mengunci owner,
   - `isOwner()` benar untuk 3 format nomor dan menolak nomor asing.
2. **Sanksi pelanggaran** — diuji nyata, bukan dibaca dari dokumen (17 pemeriksaan):
   - warn 1–2 belum menghukum, warn ke-`WARN_MUTE_THRESHOLD` → **mute** `WARN_MUTE_HOURS` jam,
   - `.unwarn` melepas mute, warn kedaluwarsa dipangkas setelah `WARN_EXPIRY_DAYS`,
   - bila `WARN_KICK_THRESHOLD>0` → `action: 'kick'`, lalu **eksekusi kick diuji nyata**: `remove` benar-benar dipanggil (audit `member_auto_kicked`), kick gagal → fallback mute (audit `auto_kick_failed_fallback_mute`), dan Owner/admin grup terbukti tidak pernah dikick,
   - antikasar: pelanggaran → hapus pesan + warn (admin grup & owner kebal),
   - antilink: tautan luar ditolak, domain resmi komunitas lolos,
   - antispam: `burst_flood` & `duplicate_flood` terdeteksi sesuai `spamMaxMessages`/`spamDuplicateMax`,
   - anti-spam **benar-benar menghukum**: pesan dihapus, warn tercatat, dan member ter-mute saat ambang tercapai (notifikasi "dibisukan" terkirim),
   - debounce anti-spam: 2 spam dalam jeda hanya menghasilkan 1 warn, tetapi **kedua pesan tetap dihapus**,
   - `ANTISPAM_WARN=false`: pesan tetap dihapus tanpa menambah warn (tanpa mute/kick).

Di akhir, script mencetak **inventaris 36 command khusus owner** dan **matriks pelanggaran → hukuman** yang dibaca dari `.env` aktif (jadi kalau kamu mengubah ambang, laporannya ikut berubah). Exit code `1` bila ada satu saja yang gagal — cocok dipakai sebagai gate sebelum deploy.

### J. Gelombang 5A — Marketplace, Musim, Anti-Kasar & Absensi Event MC

| Variabel `.env` | Default | Penjelasan |
|---|---|---|
| `MARKET_ENABLED` | `true` | Marketplace antar pemain |
| `MARKET_EXPIRE_HOURS` | `48` | Listing kedaluwarsa otomatis |
| `MARKET_MAX_ACTIVE` | `5` | Listing aktif maksimal per orang |
| `MARKET_MIN_PRICE` / `MARKET_MAX_PRICE` | `10` / `500000` | Batas harga listing (koin) |
| `MARKET_FEE_PCT` | `0` | Potongan penjual (%) |
| `SEASON_ENABLED` | `true` | Sistem musim (season) |
| `SEASON_LENGTH_DAYS` | `30` | Panjang satu musim |
| `SEASON_POINT_MESSAGE` / `SEASON_POINT_COMMAND` / `SEASON_POINT_MC_LINK` | `1` / `2` / `25` | Poin per aktivitas |
| `SEASON_REWARD_TOP1` / `TOP2` / `TOP3` | `10000` / `6000` / `3000` | Hadiah koin juara |
| `ANTITOXIC_ENABLED` | `true` | Filter kata kasar |
| `ANTITOXIC_DEFAULT_ON` | `true` | Default aktif di setiap grup |
| `ANTITOXIC_WARN` / `ANTITOXIC_DELETE` | `true` / `true` | Pelanggaran → warn & hapus pesan |
| `ATTENDANCE_ENABLED` | `true` | Absensi event MC |
| `ATTENDANCE_MINUTES` | `30` | Durasi default event |
| `ATTENDANCE_REWARD_COINS` / `REWARD_XP` | `500` / `60` | Hadiah check-in (akun tertaut) |

1. **Marketplace pemain (`.pasar`)**: jual item in-game dengan harga koin, pembeli bayar lewat **escrow** (koin langsung masuk ke penjual), listing auto-expire 48 jam, maksimal 5 listing aktif. Riwayat & statistik volume tampil di panel *Users*.
2. **Musim & Hall of Fame (`.musim`)**: poin dari chat, command, dan tautan Minecraft; papan peringkat live, sisa hari, hadiah juara 1–3 otomatis saat musim berakhir (cron 00:05 WIB), dan rekor tersimpan permanen di Hall of Fame (`.musim hof`).
3. **Anti-kasar (`.antikasar`)**: 24 kata bawaan + deteksi obfuscation (`k0nt0l`, `a$u`), per-grup `on/off`, admin bisa menambah/menghapus kata. Pelanggaran otomatis menghapus pesan dan **menjadi warn** (berujung auto-mute sesuai `WARN_MUTE_THRESHOLD`).
4. **Absensi event MC (`.absen`)**: admin membuka event → bot menerbitkan kode `EV-XXXXXX`. Pemain cukup mengetik kode di chat Minecraft; bot mencatat kehadiran, mengirim konfirmasi ke grup bridge, dan memberi koin + XP untuk akun yang sudah tertaut. Rekap (`.absen cek <kode>`) & riwayat tampil di panel *Comms*.

### K. Gelombang 5B — Staff Panel, Broadcast Terjadwal, AI Tools & Misi Komunitas

| Variabel `.env` | Default | Penjelasan |
|---|---|---|
| `PANEL_STAFF_ENABLED` | `true` | Akun staff panel tambahan (multi-user) |
| `PANEL_STAFF_MAX` | `10` | Batas akun staff tambahan |
| `PANEL_STAFF_REVOKE_ON_ROLE` | `true` | Cabut sesi saat role/status akun berubah |
| `BC_SCHEDULE_ENABLED` | `true` | Broadcast terjadwal |
| `BC_SCHEDULE_MAX_PENDING` | `20` | Batas antrean broadcast |
| `BC_SCHEDULE_MAX_RECIPIENTS` | `500` | Batas penerima per broadcast |
| `BC_SCHEDULE_MAX_DAYS` | `30` | Jarak jadwal maksimal (hari) |
| `AI_TOOLS_ENABLED` | `true` | Terjemahan & OCR via AI (butuh `AI_API_KEY`) |
| `AI_TOOLS_TIMEOUT_MS` | `30000` | Timeout permintaan AI tools |
| `AI_OCR_MAX_BYTES` | `6291456` | Batas ukuran gambar OCR |
| `FREE_AI_TOOLS_LIMIT` / `PREMIUM_AI_TOOLS_LIMIT` | `20` / `150` | Kuota harian translate + OCR |
| `COMMUNITY_GOALS_ENABLED` | `true` | Misi komunitas mingguan |
| `GOAL_CHAT_TARGET` / `GOAL_COMMAND_TARGET` / `GOAL_MC_LINK_TARGET` | `500` / `300` / `15` | Target misi minggu berjalan |
| `GOAL_CHAT_REWARD` / `GOAL_COMMAND_REWARD` / `GOAL_MC_LINK_REWARD` | `1500` / `1500` / `2500` | Hadiah koin per misi |
| `GOAL_MIN_REWARD` | `100` | Hadiah minimal per kontributor |

1. **Staff panel multi-user & role**: akun bawaan `PANEL_USERNAME` tetap **Owner** penuh, lalu Owner bisa menambah akun `moderator` (operasional: console, Minecraft, users, broadcast, backup) atau `viewer` (hanya baca) dari kartu *Panel Staff & Roles* di tab **Security**. Setiap endpoint dipetakan ke permission (`view`, `console`, `vps`, `minecraft`, `users`, `broadcast`, `backup`, `security`, `admin`), sesi otomatis dicabut saat role/status berubah, dan akun terakhir tidak bisa dikunci.
2. **Broadcast terjadwal & tersegmentasi (`.jadwal`)**: `jadwal <waktu> <segmen> | <pesan>` — waktu menerima `2j`, `besok 19:30`, atau `2026-12-01 19:30`; segmen `all`, `vip`, `active7d`, `level10`, `linked_mc`, `groups`. Worker memeriksa antrean tiap 30 detik. Bila socket WhatsApp sedang offline, jadwal **ditahan** (status tetap `scheduled`, catatan “Menunggu socket WhatsApp aktif”) dan dicoba ulang otomatis maksimal tiap 5 menit — tidak pernah ditandai `sent` palsu. Jadwal yang tertahan lebih dari 24 jam otomatis ditandai `failed`, dan pengiriman yang gagal seluruhnya juga berstatus `failed`. Batas waktu tercepat kini 45 detik sehingga `.jadwal 1m` diterima. Panel *Comms* menyediakan form, daftar jadwal, dan tombol batal.
3. **AI Translate & OCR (`.tr`, `.ocr`)**: memakai provider AI yang sama dengan `.ai` (`gemini`/`openai`/`groq`/`openrouter`, butuh `AI_API_KEY`). `.tr en <teks>` atau balas pesan lalu `.tr jp`; `.ocr` membaca teks dari foto/screenshot (Gemini via `inline_data`, provider kompatibel OpenAI via `image_url`). Keduanya memakai kuota harian `ai_tools` dan tetap jalan walau panel/DB sedang sibuk.
4. **Misi komunitas mingguan (`.misi`)**: tiga target bersama per minggu ISO (pesan, command, tautan MC) dihitung otomatis dari aktivitas member; saat target tercapai, koin dibagi ke kontributor teratas dengan **total tidak pernah melebihi pool hadiah** (`GOAL_*_REWARD`): jumlah penerima dibatasi `floor(pool / GOAL_MIN_REWARD)` dan sisa kontributor tercatat sebagai “di luar kuota hadiah”. Owner mendapat notifikasi berisi total yang dibayarkan. Progres lengkap dengan bar, kontributor, dan hadiah tampil di `.misi` serta kartu *Community Goals* di panel **Comms**.

### L. Gelombang 6 — Keamanan Lanjutan (Panel Guard, Lockdown, Audit Chain & Enkripsi Backup)

| Variabel `.env` | Default | Penjelasan |
|---|---|---|
| `PANEL_IP_ALLOWLIST` | *(kosong)* | Daftar IP/CIDR yang boleh membuka panel (dipisah koma) |
| `PANEL_LOCKOUT_THRESHOLD` | `5` | Jumlah gagal login sebelum akun/IP dikunci |
| `PANEL_LOCKOUT_WINDOW_MIN` | `15` | Jendela hitung kegagalan (menit) |
| `PANEL_LOCKOUT_MINUTES` | `15` | Durasi kunci dasar (berlipat setiap pengulangan) |
| `PANEL_LOCKOUT_MAX_MINUTES` | `1440` | Batas maksimal durasi kunci (24 jam) |
| `PANEL_BIND_SESSION_IP` | `false` | Tolak sesi yang dipakai dari IP berbeda |
| `PANEL_MAX_SESSIONS` | `5` | Batas sesi panel aktif (yang terlama dicabut otomatis) |
| `PANEL_LOGIN_ALERT` | `true` | Kirim notifikasi login sukses/gagal ke Owner via WhatsApp |
| `LOCKDOWN_MINUTES` | `60` | Durasi default lockdown darurat |
| `BACKUP_ENCRYPT_ENABLED` | `false` | Buat salinan snapshot terenkripsi AES-256-GCM |
| `BACKUP_ENCRYPT_KEY` | *(kosong)* | Kunci enkripsi backup (minimal 24 karakter acak) |
| `BACKUP_ENCRYPT_REMOVE_PLAIN` | `false` | Hapus file `.db` setelah salinan `.enc` siap & terunggah |

1. **Panel Guard (`.security` memantau)**: allowlist IP/CIDR, lockout persisten per IP **dan** per username dengan eskalasi durasi (15 → 30 → 60 menit, maks 24 jam), binding sesi ke IP, batas sesi aktif, serta notifikasi login ke Owner lewat WhatsApp. Endpoint `/api/security/guard` + tombol kunci bisa memberi ringkasan; Owner bisa membuka lockout lewat `POST /api/security/guard/unlock`.
2. **Lockdown darurat (`.lockdown`)**: `on [menit] [alasan]` membekukan bot — seluruh command non-Owner ditolak, mutasi panel dijawab `423 Locked`, dan broadcast terjadwal ditahan. Owner tetap bisa memakai bot, dan `off` mengembalikan normal. Semua aksi dicatat di rantai audit.
3. **Rantai audit tamper-evident (`.audit`)**: setiap baris `logs` disegel SHA-256 dengan `prev_hash`, sehingga penghapusan atau perubahan audit log langsung terdeteksi (`hash_mismatch` / `log_missing`). `.audit` menampilkan head hash & entri terakhir, `.audit verify 2000` memverifikasi jendela tertentu, dan panel punya tombol **Verify Chain**.
4. **Postur keamanan (`.security`)**: 15 pemeriksaan (kekuatan sandi panel, 2FA, secret sesi, binding host, allowlist, binding IP, lockout, batas sesi, integritas rantai, enkripsi backup, permission DB/.env/folder backup, whitelist Owner, status lockdown) dengan skor 0–100, grade A–D, dan saran perbaikan. Hasil terakhir juga tampil di panel *Security*.
5. **Enkripsi backup (AES-256-GCM)**: dengan `BACKUP_ENCRYPT_ENABLED=true` + `BACKUP_ENCRYPT_KEY`, setiap snapshot `.backupdb`/panel otomatis menghasilkan file `.enc` (header `CPENC1`, scrypt KDF) yang dipakai untuk upload cloud. `BACKUP_ENCRYPT_REMOVE_PLAIN=true` menghapus plaintext setelah upload sukses.

---

### M. Gelombang 7 — Operasional: Retensi Log, Health Check & Restore Terenkripsi

| Variabel `.env` | Default | Penjelasan |
|---|---|---|
| `LOG_RETENTION_DAYS` | `90` | Hapus audit log lebih tua dari N hari (`0` = nonaktif) |
| `LOG_RETENTION_MIN_KEEP` | `2000` | Selalu simpan minimal N entri terbaru |
| `DB_PATH` / `BACKUP_DIR` / `LOG_DIR` | `./database/cipismp.db` dkk | Lokasi file runtime (di-gitignore) |
| `DB_DRIVER` | otomatis | Paksa `better-sqlite3` atau `sql.js` |
| `PORT` | `3000` | Alias port panel (`PANEL_PORT` lebih diutamakan) |

1. **Retensi audit log**: cron harian 03:10 WIB memangkas `logs` + `audit_chain` secara berpasangan, jadi rantai audit tetap konsisten. Hash entri terakhir yang dipangkas disimpan sebagai *anchor* (`security.audit_anchor`) dan dipakai `verifyChain()` sebagai titik awal — penghapusan/pemalsuan tetap terdeteksi. Bisa dijalankan manual dari panel **Audit & Access → Bersihkan Log Lama** (pratinjau dulu, baru konfirmasi) atau `POST /api/logs/prune` dengan `{ "dryRun": true }` untuk melihat jumlah yang akan dihapus.
2. **Health check publik `GET /healthz`**: tanpa sesi, mengembalikan `{ ok, service, version, uptimeSec, db, wa, time }` — tidak ada username/path. Cocok untuk UptimeRobot/PM2 health check. Dibatasi 60 permintaan/menit per IP dan tetap menghormati `PANEL_IP_ALLOWLIST`. Balasan `503` bila database bermasalah.
3. **Restore backup terenkripsi**: panel sekarang menampilkan snapshot `.db.enc` (badge **ENC**), bisa diunduh, dan **bisa direstore**. Saat restore, file didekripsi ke temp dengan `BACKUP_ENCRYPT_KEY`, header SQLite divalidasi, lalu dipakai; file temp selalu dibersihkan. Kunci salah → ditolak dengan alasan `decrypt_failed`. Rotasi backup menghitung plaintext + `.enc` sebagai satu snapshot supaya tidak ada file yatim.

### N. Gelombang 8 — Game Chat: Duel PvP Escrow, Tebak Kata & Turnamen

| Command | Subcommand | Catatan |
|---|---|---|
| `.duel` | `@lawan <taruhan>`, `terima`, `tolak`, `batal`, `status` | Taruhan 100–5.000 koin/pemain, pot = 2× taruhan |
| `.tebakkata` | `<5 huruf>`, `nyerah`, `status` | 6 kesempatan, hadiah hingga 400 koin + 60 XP |
| `.turnamen` | `buat <biaya> [menit]`, `ikut`, `main`, `tebak <kata>`, `papan`, `selesai`, `batal` | Biaya 0–5.000 koin, durasi 3–120 menit (default 15) |

1. **Escrow aman**: koin penantang **dan** lawan baru dipotong saat duel diterima (`duel terima`). Duel yang kedaluwarsa/berakhir tanpa pemenang otomatis me-refund kedua pemain. Bila bot restart di tengah duel, `recoverGames()` mengembalikan escrow saat modul dimuat. Semua transisi status memakai guard `WHERE status = ...` supaya tidak ada pembayaran ganda.
2. **Duel**: setelah diterima, bot mengirim soal matematika dan kedua pemain menjawab **langsung di chat dengan angka** (tanpa prefix) dalam 45 detik. Jawaban benar pertama mengambil seluruh pot; XP +40 untuk pemenang.
3. **Tebak Kata (Wordle)**: warna `🟩` tepat, `🟨` ada di kata, `⬛` tidak ada — aturan duplikat huruf mengikuti Wordle. Bisa lewat command (`<prefix>tebakkata bunga`) atau langsung mengetik 5 huruf di chat. Hadiah 400 koin dikurangi 50 per kesempatan terpakai (minimum 100).
4. **Turnamen**: tuan rumah otomatis ikut dan membayar biaya masuk. Peserta mengambil kata rahasia masing-masing lewat `turnamen main`, lalu bersaing menyelesaikannya paling cepat. Saat waktu habis (atau `turnamen selesai` / `turnamen batal`), pot dibagikan otomatis: 60/30/10 untuk 3 peserta atau lebih, 70/30 bila hanya 2. Bila peserta kurang dari 2, seluruh biaya dikembalikan.
5. **Anti-kecurangan**: kata turnamen tidak pernah dikirim ke chat, hanya warna per huruf; jawaban duel hanya diterima dari dua pemain yang bertanding; `.turnamen` dan `.tebakkata` tidak bisa berjalan bersamaan di satu chat.

### O. Watchdog Aman — Tanpa Spam `/list` & Restart Konservatif

| Variabel `.env` | Default | Penjelasan |
|---|---|---|
| `MC_WATCHDOG_OFFLINE_STRIKES` | `3` | Jumlah cek beruntun state eksplisit `stopped`/`offline` sebelum restart |
| `MC_WATCHDOG_MAX_RESTARTS_PER_HOUR` | `3` | Batas auto-restart per jam (anti restart-loop) |
| `MC_WATCHDOG_PLAYER_LIST` | `auto` | `auto` = `/list` hanya lewat RCON, `on` = boleh console, `off` = tidak pernah |
| `MC_WATCHDOG_LIST_INTERVAL_MS` | `300000` | Jeda minimum antar `/list` (5 menit) |
| `MC_WATCHDOG_RESTART_COOLDOWN_MS` | `600000` | Jeda minimum antar auto-restart |
| `MC_WATCHDOG_AUTO_RESTART` | `true` | Matikan bila ingin watchdog hanya memantau & melapor |

1. **Tidak ada lagi "CONSOLE issued server command: /list"**: jumlah pemain hanya dibaca lewat **RCON**, maksimal sekali per 5 menit. Bila RCON belum diatur, watchdog tidak mengirim `/list` sama sekali (mode `auto`) — log console server tetap bersih. Parser juga memahami output plugin kustom seperti `ᴏɴʟɪɴᴇ • ᴀᴅᴀ 0/20`.
2. **Restart hanya saat pasti mati**: auto-restart dipicu hanya bila Pterodactyl melaporkan state eksplisit `stopped`/`offline` selama **3 cek beruntun**, lalu **dikonfirmasi ulang** tepat sebelum restart. State `starting`/`stopping`/`unknown` tidak memicu restart.
3. **API Pterodactyl error ≠ server mati**: kegagalan `/resources` hanya mencatat insiden `api_unreachable` (tanpa restart), sehingga gangguan jaringan singkat tidak lagi mematikan server.
4. **Anti restart-loop**: selain cooldown 10 menit, maksimal 3 auto-restart per jam. Setelah batas tercapai, insiden tetap dicatat dengan aksi "ditunda: batas per jam".
5. **Cara memastikan penyebab server mati**: buka panel **Minecraft → Insiden Server** (atau `/api/minecraft/incidents`). Jika ada `server_down` + `auto_restart`, penyebabnya watchdog; jika kolom aksi kosong dan console Pterodactyl tidak menampilkan "Stopping server", server kemungkinan dihentikan host (OOM/memory limit) — cek grafik RAM di panel dan pertimbangkan menaikkan limit memori.

### P. Whitelist Grup WhatsApp — Hanya Grup Terdaftar yang Dilayani

Saat bot dipakai di banyak grup, mode whitelist memastikan bot **hanya hidup di grup yang kamu izinkan**. Grup lain diabaikan sepenuhnya: tidak ada balasan, tidak ada XP, antilink, welcome, maupun reaksi — seolah bot tidak ada di sana.

| Perintah (Owner) | Fungsi |
|---|---|
| `.grouplist` | Status mode + apakah grup tempat perintah dikirim sudah terdaftar |
| `.grouplist on` / `.grouplist off` | Aktifkan / matikan mode whitelist (tersimpan di DB, tahan restart) |
| `.grouplist add` | Izinkan grup tempat perintah ini dikirim |
| `.grouplist add 120363044556677889@g.us` | Izinkan grup lain dari jauh (angka polos otomatis jadi `@g.us`) |
| `.grouplist remove [id]` | Cabut izin (tanpa `id` = grup saat ini) |
| `.grouplist list` | Lihat seluruh grup yang diizinkan |

Alias: `.gwl`, `.wg`, `.grupwhitelist`, `.whitelistgrup`.

**Perilaku penting**
1. **Chat pribadi (DM) tidak dibatasi** — member tetap bisa `.menu` lewat japri walau mode whitelist aktif.
2. **Owner tidak bisa terjebak**: perintah pengelolaan (`.grouplist …`) tetap dijalankan owner walau dikirim dari grup yang belum terdaftar, jadi grup baru bisa didaftarkan langsung dari grup itu.
3. **Daftar disimpan di SQLite** tabel `group_whitelist` (`jid`, `name`, `note`, `added_by`, `added_at`, `updated_at`), status ON/OFF di tabel `settings` kunci `group_whitelist_enabled`. Semua perubahan masuk audit log kategori `group_whitelist` (`.audit`).
4. **Seed dari `.env`**: isi `GROUP_WHITELIST=120363xxx@g.us,120363yyy@g.us` lalu restart. Seed dijalankan **sekali** saat pertama kali (ditandai setting `group_whitelist_seeded`), jadi kalau daftar sengaja dikosongkan, restart tidak mengisinya lagi. Status awal bisa diatur lewat `GROUP_WHITELIST_ENABLED=true` — nilai ini dipakai sampai Owner menekan `.grouplist on`/`off` pertama kali, setelah itu pilihan Owner yang menang.
5. **Beda dengan `.whitelist`**: `.whitelist` = sinkronisasi whitelist **Minecraft** (akun yang boleh join server), sedangkan `.grouplist` = gerbang **grup WhatsApp** yang boleh memakai bot. Keduanya berdiri sendiri.
6. **Uji tanpa WhatsApp**: `npm run verify:whitelist` (42 pemeriksaan: normalisasi JID termasuk format grup lama, CRUD, toggle, prioritas `.env` vs Owner, seed sekali, gate asli di `index.js`, dan bukti bot benar-benar bisu di grup tak terdaftar).

Cara cepat mengambil ID grup: kirim `.grouplist add` dari grup tersebut (ID otomatis terdaftar dan tertulis di balasan), atau salin angka dari tautan undangan grup lalu tambahkan `@g.us`.

---

## 11. Daftar Command Lengkap (Fase 1 s/d Fase 12 — 115 Command Utama)

| Kategori | Command | Fungsi Singkat |
|---|---|---|
| **Info** | `.menu` (`all` / `<kategori>`), `.ping`, `.profil`, `.vip`, `.owner`, `.cekjid` | Kartu menu utama, status respon & RAM, kartu profil kustom, cek masa aktif Sakura VIP, vCard Owner, & diagnosa JID/nomor owner |
| **Grup** | `.welcome` (`on`/`off`/`setjoin`/`setleave`/`test`) | Kartu sambutan & perpisahan member bergambar |
| **Grup** | `.antilink` (`on`/`off`), `.antispam` (`on`/`off`), `.mute` (`on`/`off`) | Sensor tautan luar otomatis, pelindung banjir pesan (masuk sistem warn → mute/kick), & bisukan bot di grup |
| **Grup** | `.warn` (`list`), `.unwarn`, `.faq` (`tambah`/`hapus`/`statistik`) | Peringatan bertingkat + auto-mute, & auto-responder FAQ berbasis kata kunci |
| **Grup** | `.antikasar` (`on`/`off`/`tambah`/`hapus`/`daftar`) | Filter kata kasar dengan deteksi obfuscation, terintegrasi warn |
| **Grup** | `.tagall`, `.hidetag`, `.kick`, `.promote`, `.demote`, `.buka`, `.tutup` | Panggil member, pengumuman tersembunyi, moderasi member & buka/tutup grup |
| **Ekonomi & Level** | `.saldo`, `.daily`, `.weekly`, `.kerja`, `.transfer`, `.leaderboard` (`saldo`/`level`), `.level` | Dompet Sakura Coin, klaim beruntun, kerja kawaii, transfer koin, kartu Top 10 & progres XP otomatis |
| **Ekonomi & Level** | `.redeem`, `.ajak` (`top`), `.pakai` | Tukar voucher, program undang teman (kode unik), & bonus koin pemula |
| **Ekonomi & Level** | `.pasar` (`jual`/`beli`/`batal`/`saya`), `.musim` (`hof`/`tutup`) | Marketplace escrow antar pemain & papan poin musim + Hall of Fame |
| **Tools** | `.tr` (`translate`), `.ocr` | Terjemahan AI & baca teks dari gambar/screenshot (kuota harian `ai_tools`) |
| **Tools** | `.sticker` (`.s` / `.s crop` / `.s Pack \| Author`), `.toimg` | Pembuat stiker foto & video/GIF ber-EXIF serta pengubah stiker menjadi PNG |
| **Tools** | `.stickeraudio` (`.sa` / `.saudio` / `.stikersuara`) | Video bersuara menjadi **stiker bersuara** (ikon speaker, suara asli video; dipotong 7 detik, `crop`, `pisah` & `Pack \| Author` didukung) |
| **Tools** | `.tiktok` (`.tt`), `.ig`, `.yt` / `.ytmp3`, `.dl` | Downloader TikTok tanpa WM, Reels/Post IG, YouTube MP4/MP3 & auto-router dengan fallback API + info sisa limit |
| **Minecraft & AI** | `.server` (`.mc` / `.ip`), `.ai` (`.tanya`) | Kartu status server Minecraft (Java + Geyser Bedrock) via `mcsrvstat` & chat AI multi-provider berlimit harian |
| **Minecraft & AI** | `.link` (`bedrock` / `verif`), `.unlink`, `.akun`, `.tukar` | Verifikasi akun WA $\leftrightarrow$ Minecraft Java/Bedrock, info jam bermain, & tukar koin ke item in-game berkuota harian (auto-refund bila gagal) |
| **Komunitas** | `.giveaway` (`list`/`buat`/`end`/`reroll`/`batal`), `.ikut` | Giveaway berdurasi dengan tombol publik & undian pemenang + pembagian koin otomatis |
| **Komunitas** | `.absen` (`buka`/`tutup`/`cek`) | Absensi event MC via kode check-in di chat in-game |
| **Komunitas** | `.misi` (`goals`) | Progres misi komunitas mingguan: pesan, command & tautan MC + reward koin |
| **Komunitas** | `.event` (`tambah`/`uji`/`hapus`), `.lapor`, `.tiket` (`balas`/`tutup`) | Pengingat event sekali/berulang via `node-cron` WIB & tiket bantuan 2 arah WA $\leftrightarrow$ Discord |
| **Komunitas** | `.topserver` (`playtime`/`quest`), `.quest` (`klaim`) | Kartu Canvas Top 10 Jam Main MC / Penyelesai Misi & 3 Quest Harian acak per user (reset 00:00 WIB) |
| **Kawaii** | `.anime`, `.gacha` (`1`/`10`/`info`/`tukar`), `.koleksi` | Gambar anime acak, Gacha Waifu `N/R/SR/SSR` berkartu Canvas + Pity 50x, & album koleksi |
| **Kawaii** | `.pet` (`adopsi`/`makan`/`main`/`tidur`/`nama`), `.toko`, `.ultah` | Pet Virtual berkartu Canvas, Butik Background/Bingkai/Gelar `.profil`, & pengingat ulang tahun WIB |
| **Hiburan & Game** | `.kuis`, `.tebakgambar`, `.ramalan`, `.quotes`, `.suit`, `.slot` | Kuis trivia & tebak gambar rebus (jawab langsung di chat), Omikuji harian, kutipan anime, suit & mesin slot |
| **Hiburan & Game** | `.duel` (`@lawan <taruhan>` / `terima` / `tolak` / `batal` / `status`) | Duel 1 lawan 1 dengan **escrow koin**; pemenang jawaban matematika tercepat mengambil pot |
| **Hiburan & Game** | `.tebakkata` (`<kata>` / `nyerah` / `status`) | Wordle 5 huruf bahasa Indonesia, 6 kesempatan, hadiah koin + XP |
| **Hiburan & Game** | `.turnamen` (`buat` / `ikut` / `main` / `tebak` / `papan` / `selesai` / `batal`) | Turnamen tebak kata berbayar; pot dibagi 60% / 30% / 10% ke juara |
| **Owner** | `.bc`, `.bcmc`, `.bcdc`, `.bcall`, `.ya`, `.batal` | Broadcast ke WA / Minecraft / Discord / Semua dengan preview, konfirmasi 30 detik & cooldown 60 detik |
| **Owner** | `.bridge`, `.start`, `.stop`, `.restart`, `.backup`, `.console`, `.backupdb` | Kelola bridge 2 arah + privasi, kontrol power & backup Pterodactyl, console ber-whitelist aman, & backup DB |
| **Owner** | `.grouplist` (`on`/`off`/`add`/`remove`/`list`), alias `.gwl`/`.wg` | Whitelist grup WhatsApp: hanya grup terdaftar yang dilayani saat mode aktif |
| **Owner** | `.ban`, `.unban`, `.banlist`, `.self`, `.public`, `.maintenance` | Blokir/pulihkan user, daftar ban, kontrol Mode Self/Public, & Mode Maintenance berpesan kustom |
| **Owner** | `.jadwal` (`batal`) | Broadcast terjadwal & tersegmentasi (vip, aktif 7 hari, level 10, akun MC tertaut) |
| **Owner** | `.lockdown` (`on`/`off`/`status`), `.security`, `.audit` (`verify`) | Bekukan bot darurat, audit postur keamanan 15 pemeriksaan, & verifikasi rantai audit tamper-evident |
| **Owner** | `.voucher` (`buat`/`daftar`/`hapus`), `.doctor` (`.health`), `.addprem`, `.delprem`, `.listprem`, `.restartbot` (`.reload`), `.eval`, `.logs`, `.whitelist` (`status`/`sync`/`cek`/`hapus`) | Kelola Sakura VIP berdurasi, hot-reload command / restart proses bot, sandbox `.eval` aman, & panel diagnostik 24/7 |

---

## 12. Cipi Panel (`CP`) — Bot & Resource Control Dashboard

**Cipi Panel (`CP`)** adalah dashboard web bergaya infrastruktur (*Pterodactyl Wings / Vercel*) untuk memantau resource proses & VPS secara real-time serta mengoperasikan seluruh modul bot dari browser.

### Fitur Utama Cipi Panel (`CP`)
- **Brand & Tema Ganda**: Monogram **`CP` (Cipi Panel)** dengan dukungan penuh **Dark Mode** (`Zinc Carbon`) & **Light Mode** (`Daylight Slate`), font lokal *self-hosted* (`Inter` + `JetBrains Mono`), dan angka `tabular-nums`.
- **Real-Time Telemetry & Live Console (`SSE /api/stream`)**: Grafik HiDPI 60-sampel untuk CPU %, Node RSS / V8 Heap, Event-Loop Latency (`ms`), serta *live console* interaktif (`help`, `status`, `mem`, `reload`, `gc`, `backup`, `say <jid> <pesan>`).
- **8 Modul Operasional**: `Console & Graphs`, `VPS Terminal`, `Runtime & Commands` (115 command + insiden watchdog + raport mingguan), `WhatsApp Pairing` (kode 8 digit, reset sesi rusak, status ONLINE/UNPAIRED live), `Minecraft & Wings` (probe server + power + RCON ber-whitelist), `Users & Economy` (inspektor koin/VIP/ban), `Broadcast & Tickets` (broadcast langsung + **Scheduled Broadcasts** tersegmentasi & **Community Goals**), `Backups & Storage` (snapshot `.db` + WAL checkpoint + restore 1 klik), `Security & 2FA` (TOTP, sesi per-device, audit terminal, warn/mute + anti-raid, serta **Panel Staff & Roles** multi-user), dan `Audit & Access` (`HMAC-SHA256` session + rate-limiter + permission matrix per role + allowlist IP & lockout persisten) — dilengkapi kartu *Health Check (Doctor)*, *Top Commands*, *Cloud Backup*, *Season Leaderboard*, *Player Marketplace*, *Attendance Events*, *Anti-Kasar Filter*, *Security Posture & Audit Chain*, dan halaman publik `/status`.

### Cara Pasang Cipi Panel di VPS (satu perintah)

Kalau bot sudah jalan di VPS dengan PM2, cukup jalankan:

```bash
bash scripts/enable-panel.sh
```

Script ini otomatis:
1. mem-backup `.env` (`.env.bak-<waktu>`, permission `600`),
2. mengisi `PANEL_ENABLED=true`, `PANEL_HOST=0.0.0.0`, `PANEL_PORT`, `PANEL_USERNAME`,
3. membuat `PANEL_PASSWORD` (20 karakter acak) & `PANEL_SESSION_SECRET` bila masih kosong,
4. merestart PM2 `cipismp-wa-bot`, menunggu health check, lalu mencetak **URL login + username + password** (password hanya ditampilkan sekali).

Opsi berguna:

```bash
bash scripts/enable-panel.sh --port 8080          # ganti port
bash scripts/enable-panel.sh --user admin         # ganti username
bash scripts/enable-panel.sh --password 'RahasiaKuat123'   # password sendiri (min 10 karakter)
bash scripts/enable-panel.sh --reset-password     # buat password acak baru
bash scripts/enable-panel.sh --dry-run            # lihat rencana, tanpa mengubah file
bash scripts/enable-panel.sh --no-restart         # hanya ubah .env, restart manual nanti
```

> Bila port yang diminta sudah dipakai proses lain (mis. container Docker di port 3000), script mendeteksinya dan otomatis memindahkan panel ke port bebas berikutnya (3001, 3002, …) — jadi panel tidak lagi "terlihat aktif" padahal gagal bind.

Setelah itu buka `http://<IP-VPS>:<port>` dari browser HP/laptop. Bila belum terbuka dari luar, izinkan port-nya:

```bash
sudo ufw allow 3000/tcp     # sesuaikan port
```

> **Keamanan**: panel memakai HTTP biasa. Untuk akses dari internet, sebaiknya pasang HTTPS (domain + Caddy/Nginx reverse proxy) atau **Cloudflare Tunnel** (tanpa membuka port), lalu aktifkan 2FA di menu **Security**. Jangan pakai password yang sama dengan akun lain.

### Pasang Domain + HTTPS untuk Cipi Panel (Caddy)

Cipi Panel **tidak menyimpan nama domain** — ia hanya mendengarkan HTTP di port lokal. Nama domain diurus oleh reverse proxy (Caddy). Kalau DNS subdomain sudah menunjuk ke VPS tetapi Caddy belum punya blok untuk nama itu, browser gagal handshake dan muncul:

```
ERR_SSL_PROTOCOL_ERROR — bot.domainkamu.com sent an invalid response
```

Perbaikannya satu perintah (butuh Caddy terpasang, `sudo apt install -y caddy`):

```bash
bash scripts/enable-domain.sh bot.domainkamu.com
# sama dengan: npm run panel:domain -- bot.domainkamu.com
```

Script ini otomatis:
1. mencari port Cipi Panel yang benar-benar hidup (cek `/healthz`, bukan asal port 3000 — port itu bisa dipakai Docker),
2. mem-backup Caddyfile ke `Caddyfile.bak-domain-<waktu>`,
3. menambah blok `bot.domainkamu.com { reverse_proxy 127.0.0.1:<port-panel> }` (idempoten, tidak dobel),
4. `caddy validate` + reload tanpa downtime; Caddyfile otomatis dipulihkan bila tidak valid,
5. memverifikasi `https://bot.domainkamu.com/healthz` → `200`.

Syarat di luar script: record DNS `A` untuk subdomain → IP VPS, dan port 80/443 terbuka (`sudo ufw allow 80,443/tcp`). Sertifikat HTTPS diterbitkan otomatis oleh Caddy (Let's Encrypt).

Opsi lain:

```bash
bash scripts/enable-domain.sh bot.domainkamu.com --dry-run        # lihat blok Caddy, tanpa ubah file
bash scripts/enable-domain.sh bot.domainkamu.com --port 8080      # paksa port panel
bash scripts/enable-domain.sh bot.domainkamu.com --no-reload      # tulis blok saja
bash scripts/enable-domain.sh bot.domainkamu.com --caddyfile /path/Caddyfile
```

Setelah domain hidup, port panel tidak perlu dibuka ke publik — tutup lagi bila sempat dibuka (`sudo ufw delete allow 3000/tcp`).

### Kalau domain masih gagal dibuka (diagnosa satu perintah)

Kalau browser masih menampilkan `ERR_SSL_PROTOCOL_ERROR`, `ERR_CONNECTION_REFUSED`, atau `502`, jalankan:

```bash
bash scripts/diagnose-domain.sh bot.domainkamu.com
# sama dengan: npm run panel:diagnose -- bot.domainkamu.com
```

Script ini **read-only** (tidak mengubah apa pun) dan melaporkan berurutan:
1. **DNS A & AAAA** — record `AAAA` yang menunjuk mesin lain adalah penyebab tersembunyi paling sering: browser modern mendahulukan IPv6 sehingga gagal walau IPv4 benar,
2. siapa yang mendengarkan port **80/443** dan port panel mana yang benar-benar membalas `/healthz`,
3. status Caddy, blok site untuk domain itu, hasil `caddy validate`, deteksi `auto_https off`,
4. aturan **ufw** untuk 80 & 443,
5. handshake TLS + `/healthz` (termasuk kode 421/502),
6. log Caddy terakhir yang memuat error ACME/sertifikat,
7. **kesimpulan otomatis** berisi penyebab dan perintah perbaikannya. Bila semua bersih, masalahnya di perangkat klien (cache DNS, antivirus, jam tidak akurat, coba data seluler/incognito).

Opsi: `--port <angka>` untuk memaksa port panel, `--caddyfile <path>` bila Caddyfile bukan di `/etc/caddy/Caddyfile`.

### Menjalankan Cipi Panel secara Manual
```bash
# Aktif otomatis bersama bot WhatsApp jika PANEL_ENABLED=true di .env:
PANEL_ENABLED=true PANEL_PORT=3000 PANEL_PASSWORD=rahasia_kuat npm start

# Atau jalankan Cipi Panel secara mandiri:
npm run panel

# Uji otomatis seluruh endpoint, SSE, CLI, keamanan, & UI Cipi Panel:
npm run test:panel

# Buat file HTML mandiri (CSS + JS inline) untuk dibuka tanpa server:
npm run panel:build
# -> panel/public/panel-standalone.html ; index.html TIDAK diubah
```


