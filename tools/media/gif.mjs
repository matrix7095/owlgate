// Encodes [{ svg, delay }] frames into an animated GIF with gifenc.
// After the first frame, pixels that match the previous frame are left transparent, so frames that only move the
// progress line cost a few bytes and the still parts of the layout never flicker or re-band.
export function encodeGif(frames, { render, gifenc }) {
  const { GIFEncoder, quantize, applyPalette } = gifenc;
  const gif = GIFEncoder();
  let prev = null;
  for (const frame of frames) {
    const { pixels, width, height } = render(frame.svg);
    if (!prev) {
      const palette = quantize(pixels, 256);
      gif.writeFrame(applyPalette(pixels, palette), width, height, { palette, delay: frame.delay, dispose: 1 });
    } else {
      const changed = [];
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] !== prev[i] || pixels[i + 1] !== prev[i + 1] || pixels[i + 2] !== prev[i + 2]) changed.push(i);
      }
      const sample = new Uint8Array(Math.max(changed.length, 1) * 4);
      changed.forEach((p, j) => sample.set(pixels.subarray(p, p + 4), j * 4));
      const palette = quantize(sample, 255);
      const index = new Uint8Array(width * height);
      const mapped = applyPalette(sample, palette);
      changed.forEach((p, j) => { index[p / 4] = mapped[j] + 1; });
      gif.writeFrame(index, width, height, { palette: [[0, 0, 0], ...palette], delay: frame.delay, transparent: true, transparentIndex: 0, dispose: 1 });
    }
    prev = Uint8Array.from(pixels);
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}
