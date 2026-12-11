import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BORDER_TOLERANCE = 12;

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodePngRgb(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    return { error: "invalid_png_signature" };
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (width < 8 || height < 8) return { error: `too_small(${width}x${height})` };
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    return { error: `unsupported_png_format(depth=${bitDepth},colorType=${colorType})` };
  }
  const bpp = colorType === 6 ? 4 : 3;
  let pos = 8;
  const idats = [];
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    if (pos + 12 + len > buf.length) return { error: "truncated_png_chunk" };
    if (type === "IDAT") idats.push(buf.subarray(pos + 8, pos + 8 + len));
    pos += 12 + len;
    if (type === "IEND") break;
  }
  if (idats.length === 0) return { error: "missing_idat" };

  let raw;
  try {
    raw = inflateSync(Buffer.concat(idats));
  } catch {
    return { error: "idat_inflate_failed" };
  }
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) return { error: "truncated_scanlines" };
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const dst = pixels.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? dst[i - bpp] : 0;
      const b = prev ? prev[i] : 0;
      const c = prev && i >= bpp ? prev[i - bpp] : 0;
      let val = row[i];
      if (filter === 1) val = (val + a) & 0xff;
      else if (filter === 2) val = (val + b) & 0xff;
      else if (filter === 3) val = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (val + paethPredictor(a, b, c)) & 0xff;
      else if (filter !== 0) return { error: `unsupported_filter(${filter})` };
      dst[i] = val;
    }
  }
  const pixelAt = (x, y) => {
    const off = (y * width + x) * bpp;
    return [pixels[off], pixels[off + 1], pixels[off + 2]];
  };
  return { width, height, pixelAt };
}

function rgbDist(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

function luminance(c) {
  return (c[0] + c[1] + c[2]) / 3;
}

/**
 * Validates a captured desktop Orca scenario panel PNG against outer-canvas
 * uniformity and expected theme luminance. Rejects Orca main-window grabs,
 * stale-frame bleeds, and partial-width composites.
 *
 * @param {string} filePath
 * @param {"dark" | "light"} theme
 * @param {number} [expectedWidth]
 */
export function validatePanelShotPng(filePath, theme, expectedWidth) {
  let buf;
  try {
    buf = readFileSync(filePath);
  } catch {
    return { ok: false, reason: "file_unreadable", width: 0, height: 0, sha256: "" };
  }
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const decoded = decodePngRgb(buf);
  if ("error" in decoded) {
    return { ok: false, reason: decoded.error, width: 0, height: 0, sha256 };
  }
  const { width, height, pixelAt } = decoded;
  if (typeof expectedWidth === "number" && expectedWidth > 0 && width !== expectedWidth) {
    return { ok: false, reason: `width_mismatch(${width}!=${expectedWidth})`, width, height, sha256 };
  }
  const tl = pixelAt(2, 2);
  const tr = pixelAt(width - 3, 2);
  const bl = pixelAt(2, height - 3);
  const br = pixelAt(width - 3, height - 3);
  if (
    rgbDist(tl, tr) > BORDER_TOLERANCE ||
    rgbDist(tl, bl) > BORDER_TOLERANCE ||
    rgbDist(tl, br) > BORDER_TOLERANCE
  ) {
    return {
      ok: false,
      reason: `corner_mismatch(tl=${tl.join(",")},tr=${tr.join(",")},bl=${bl.join(",")},br=${br.join(",")})`,
      width,
      height,
      sha256,
    };
  }
  let topVar = 0;
  for (let x = 2; x < width - 2; x++) {
    if (rgbDist(pixelAt(x, 2), tl) > BORDER_TOLERANCE) topVar++;
  }
  if (topVar > 0) {
    return { ok: false, reason: `top_edge_nonuniform(${topVar})`, width, height, sha256 };
  }
  let rightVar = 0;
  for (let y = 2; y < height - 2; y++) {
    if (rgbDist(pixelAt(width - 3, y), tr) > BORDER_TOLERANCE) rightVar++;
  }
  if (rightVar > 0) {
    return { ok: false, reason: `right_edge_nonuniform(${rightVar})`, width, height, sha256 };
  }
  const lum = luminance(tl);
  if (theme === "dark" && lum > 60) {
    return { ok: false, reason: `dark_canvas_too_bright(${lum.toFixed(1)})`, width, height, sha256 };
  }
  if (theme === "light" && lum < 220) {
    return { ok: false, reason: `light_canvas_too_dark(${lum.toFixed(1)})`, width, height, sha256 };
  }
  return { ok: true, reason: "ok", width, height, sha256 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , pngPath, theme, expectedWidthRaw] = process.argv;
  if (!pngPath || (theme !== "dark" && theme !== "light")) {
    console.error("Usage: node tools/validate-panel-shot.mjs <png-path> <dark|light> [expected-width]");
    process.exit(2);
  }
  const expectedWidth = expectedWidthRaw ? Number.parseInt(expectedWidthRaw, 10) : undefined;
  const result = validatePanelShotPng(pngPath, theme, Number.isFinite(expectedWidth) ? expectedWidth : undefined);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(result.ok ? 0 : 1);
}
