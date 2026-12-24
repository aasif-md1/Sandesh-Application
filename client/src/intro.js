// All distances on the bird are in the original sandesh.svg coordinates.
// Draw vectors at display resolution, including the full-screen close-ups.
export const duration = 2620;
export const titleFont = '740 64px "Bricolage Grotesque Variable", sans-serif';

const mix = (a, b, t) => a + (b - a) * t;
function ease(time, start, end) {
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

const text = 'Sandesh';

function wordmark(ctx, x, y, size, time, dark) {
  if (time < 455 || time >= 2296) return;
  ctx.save();
  ctx.font = titleFont;
  ctx.fillStyle = dark ? '#edfffa' : '#0a3636';
  const widths = Array.from(text, c => ctx.measureText(c).width);
  const space = -2.8;
  const width = widths.reduce((a, b) => a + b) + space * (text.length - 1);
  ctx.translate(x, y);
  ctx.scale(size / 64, size / 64);
  let left = -width / 2;
  widths.forEach((advance, i) => {
    // Keep each glyph at its natural width and height throughout the reveal.
    const phase = time - i * 49;
    const rise = 1 - ease(phase, 455, 970);
    const release = ease(time - i * 16, 1860, 2200);
    const spread = 1 - ease(time, 480, 1140);
    ctx.save();
    ctx.globalAlpha = (1 - rise) * (1 - release);
    ctx.translate(left + advance / 2 + (i - 3) * 7 * spread, -22 + 28 * rise + release * 9);
    ctx.fillText(text[i], -advance / 2, 22);
    ctx.restore();
    left += advance + space;
  });
  ctx.restore();
}

export function createIntro(svg) {
  const [head, beak, fold, tail, wing] = Array.from(
    svg.matchAll(/\sd="([^"]+)"/g), match => new Path2D(match[1])
  );
  if (!wing) throw new Error('Missing Sandesh logo paths');

  return function frame(ctx, w, h, time, dark, target) {
    const title = Math.min(w * .139, h * .13, 66);
    const mark = title * 2.17;
    const pull = 1 - ease(time, -30, 880);
    const seat = ease(time, 285, 950);
    const zoom = 1 + .13 * ease(time, 1660, 2230);
    const land = ease(time, 2060, duration);
    const fade = ease(time, 2120, 2570);
    const size = mark * zoom * Math.pow(2.84, pull);
    const y = h / 2 - title * .68 * seat * zoom;
    const x = w / 2;
    const palette = dark ? ['#30bbb8', '#91edbb', '#39d8b8'] : ['#007978', '#6cde9c', '#00b89e'];

    function bird(cx, cy, width, colors) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(width / 976, width / 976);
      ctx.translate(-627, -641);
      ctx.fillStyle = colors[0];
      ctx.fill(head);
      ctx.fill(beak);
      ctx.fill(fold);
      ctx.fillStyle = colors[1];
      ctx.fill(tail);
      ctx.fillStyle = colors[2];
      ctx.fill(wing);
      ctx.restore();
    }

    // The two flat colourways trade places across the same silhouette.
    // Both drawings share a centre and scale, keeping the edges aligned.
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    const change = ease(time, 135, 880);
    if (change < 1) {
      const ivory = dark ? '#bff9e8' : '#f6fffa';
      ctx.fillStyle = dark ? '#064647' : '#007978';
      ctx.fillRect(0, 0, w, h);
      bird(x, y, size, [ivory, ivory, ivory]);
      const slope = Math.min(w * .27, h * .36);
      const edge = h + slope - (h + slope) * change;
      ctx.beginPath();
      ctx.moveTo(0, edge);
      ctx.lineTo(w, edge - slope);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.clip();
    }
    ctx.globalAlpha = 1 - fade;
    ctx.fillStyle = dark ? '#0b191d' : '#fafbf8';
    ctx.fillRect(0, 0, w, h);
    wordmark(ctx, x, y + (mark / 2 + title * .99) * zoom, title * zoom, time, dark);

    ctx.globalAlpha = target ? 1 : 1 - fade;
    const cx = mix(x, target?.x ?? x, land), cy = mix(y, target?.y ?? y, land);
    const width = mix(size, target?.size ?? size * 1.64, land);
    bird(cx, cy, width, palette);
    if (target?.image?.naturalWidth && land > .75) {
      ctx.globalAlpha = ease(land, .75, 1);
      ctx.drawImage(target.image, cx - width / 2, cy - width / 2, width, width);
    }
    ctx.restore();
  };
}
