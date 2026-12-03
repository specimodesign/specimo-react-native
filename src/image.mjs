/** Crop a device screenshot to the screen area and scale it to 1× (dp/pt), averaging each block of pixels. */
import { PNG } from 'pngjs';

export function cropAndScale(buf, [cx, cy, cw, ch], scale) {
  const src = PNG.sync.read(buf);
  const W = Math.max(1, Math.round(cw / scale));
  const H = Math.max(1, Math.round(ch / scale));
  const out = new PNG({ width: W, height: H });
  for (let y = 0; y < H; y++) {
    const sy0 = cy + y * scale, sy1 = Math.min(cy + (y + 1) * scale, src.height);
    for (let x = 0; x < W; x++) {
      const sx0 = cx + x * scale, sx1 = Math.min(cx + (x + 1) * scale, src.width);
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = Math.floor(sy0); yy < Math.ceil(sy1); yy++) {
        for (let xx = Math.floor(sx0); xx < Math.ceil(sx1); xx++) {
          if (xx < 0 || yy < 0 || xx >= src.width || yy >= src.height) continue;
          const i = (yy * src.width + xx) * 4;
          r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; a += src.data[i + 3]; n++;
        }
      }
      const o = (y * W + x) * 4;
      out.data[o] = n ? Math.round(r / n) : 255;
      out.data[o + 1] = n ? Math.round(g / n) : 255;
      out.data[o + 2] = n ? Math.round(b / n) : 255;
      out.data[o + 3] = n ? Math.round(a / n) : 255;
    }
  }
  return PNG.sync.write(out);
}
