import type { DiagramCrop } from '../data/questions/types';

/**
 * Cut a diagram out of a chapter photo, cover the printed label words the questions ask about,
 * and print numbers (1, 2, …) in their place, as on a school question paper.
 * Boxes are in thousandths of the photo's width and height.
 */
export async function cutDiagram(photo: { media_type: string; data: string }, crop: DiagramCrop, maxSide = 900): Promise<string> {
  const bytes = Uint8Array.from(atob(photo.data), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type: photo.media_type }));
  const W = bmp.width, H = bmp.height;
  const px = (b: number[]) => ({ x: (b[0] / 1000) * W, y: (b[1] / 1000) * H, w: ((b[2] - b[0]) / 1000) * W, h: ((b[3] - b[1]) / 1000) * H });
  // a little margin around the diagram so arrows and edges aren't clipped
  const d = px(crop.box);
  const pad = Math.max(d.w, d.h) * 0.03;
  const sx = Math.max(0, d.x - pad), sy = Math.max(0, d.y - pad);
  const sw = Math.min(W - sx, d.w + pad * 2), sh = Math.min(H - sy, d.h + pad * 2);
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(bmp, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  for (const l of crop.labels) {
    const b = px(l.box);
    const x = (b.x - sx) * scale, y = (b.y - sy) * scale, w = b.w * scale, h = b.h * scale;
    const m = 2;
    c.fillStyle = '#fff';
    c.fillRect(x - m, y - m, w + m * 2, h + m * 2);
    const size = Math.max(14, Math.min(28, h * 1.1));
    c.font = `700 ${size}px system-ui, sans-serif`;
    c.fillStyle = '#111';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(String(l.n), x + w / 2, y + h / 2);
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}
