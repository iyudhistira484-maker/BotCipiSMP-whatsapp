#!/usr/bin/env node
/**
 * Deobfuscate script besar dari terminal (tanpa lewat WhatsApp).
 *
 * Batas .dcode di WhatsApp adalah 2 MB (lib/codec.js MAX_SCRIPT_DOC_BYTES) supaya
 * proses bot tetap ringan. Untuk file raksasa (10-50 MB) pakai CLI ini di VPS:
 *
 *   node scripts/deobf.js XCDDOS.js XCDDOS-clean.js
 *   node --max-old-space-size=4096 scripts/deobf.js big.js out.js
 *
 * Opsi:
 *   --audit-only   hitung sisa obfuscation tanpa menulis file output
 *   --slice=N      hanya proses N KB pertama (untuk cek pola cepat)
 */

const fs = require('fs');
const path = require('path');
const {
  deobfuscateAndBeautifyJavaScript,
  auditObfuscationResidue,
} = require('../lib/script-codec');

function humanSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatResidue(residue) {
  const parts = [];
  if (residue.stringArrays) parts.push(`${residue.stringArrays} string-array`);
  if (residue.decoderCalls) parts.push(`${residue.decoderCalls} decoder`);
  if (residue.rotators) parts.push(`${residue.rotators} rotator`);
  if (residue.arrayIndexChains) parts.push(`${residue.arrayIndexChains} index-chain`);
  if (residue.base64Blobs) parts.push(`${residue.base64Blobs} blob base64`);
  if (residue.orderStrings) parts.push(`${residue.orderStrings} string orde`);
  if (residue.junkNumericObjects) parts.push(`${residue.junkNumericObjects} objek junk`);
  if (residue.dynamicEval) parts.push(`${residue.dynamicEval} eval/atob`);
  if (residue.hexIdentifiers) parts.push(`${residue.hexIdentifiers} nama _0x`);
  if (residue.renamedArgs) parts.push(`${residue.renamedArgs} parameter callback (argN, hasil humanizer kami)`);
  if (parts.length === 0) return 'tidak ada';
  return parts.join(', ');
}

function main() {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const positional = argv.filter((a) => !a.startsWith('--'));
  const sliceArg = [...flags].find((f) => f.startsWith('--slice='));

  if (positional.length === 0) {
    console.log('Pakai: node scripts/deobf.js <input.js> [output.js] [--audit-only] [--slice=KB]');
    process.exit(1);
  }

  const inputPath = path.resolve(positional[0]);
  if (!fs.existsSync(inputPath)) {
    console.error(`File tidak ditemukan: ${inputPath}`);
    process.exit(1);
  }

  let source = fs.readFileSync(inputPath, 'utf8');
  const originalSize = Buffer.byteLength(source, 'utf8');

  if (sliceArg) {
    const kb = Number(sliceArg.split('=')[1]) || 256;
    source = source.slice(0, kb * 1024);
    console.log(`[SLICE] Hanya ${kb} KB pertama yang diproses (dari ${humanSize(originalSize)}).`);
  }

  console.log(`[IN]    ${path.basename(inputPath)} — ${humanSize(Buffer.byteLength(source, 'utf8'))}`);
  console.log('[RUN]   Menganalisis pola obfuscation...');

  const started = Date.now();
  let result;
  try {
    result = deobfuscateAndBeautifyJavaScript(source);
  } catch (err) {
    console.error(`[ERR]   ${err.message}`);
    process.exit(2);
  }
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  const outBytes = Buffer.byteLength(result.code, 'utf8');

  console.log(`[ENGINE] ${result.techniques.join(' + ')}`);
  console.log(`[STATS]  lapis dibuka: ${result.layersUnpacked} | string dipulihkan: ${result.stringsRestored} | nama dirapikan: ${result.identifiersRenamed}`);
  console.log(`[SYNTAX] ${result.syntaxValid ? 'valid' : 'TIDAK valid — cek manual'}`);
  console.log(`[AUDIT]  ${result.fullyDecoded ? 'BERSIH' : 'BELUM BERSIH'} (structural ${result.residue.structuralScore})`);
  console.log(`         sisa: ${formatResidue(result.residue)}`);
  console.log(`[TIME]   ${elapsed}s untuk ${humanSize(originalSize)}`);

  if (flags.has('--audit-only')) {
    const raw = auditObfuscationResidue(source);
    console.log(`[RAW]    file asli sebelum decode: structural ${raw.structuralScore} | ${formatResidue(raw)}`);
    return;
  }

  const outPath = path.resolve(positional[1] || inputPath.replace(/\.js$/i, '') + '-clean.js');
  fs.writeFileSync(outPath, result.code, 'utf8');
  console.log(`[OUT]    ${outPath} — ${humanSize(outBytes)}`);
}

main();
