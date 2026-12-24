// All distances on the bird are in the original sandesh.svg coordinates.
// Draw vectors at display resolution, including the full-screen close-ups.
export const duration = 2620;
export const titleFont = '740 64px "Bricolage Grotesque Variable", sans-serif';

const mix = (a, b, t) => a + (b - a) * t;
function ease(time, start, end) {
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function gradient(ctx, x, y, u, v, stops) {
  const paint = ctx.createLinearGradient(x, y, u, v);
  for (const [at, color] of stops) paint.addColorStop(at, color);
  return paint;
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
    // Turn the letters into the light, left to right, on one shared baseline.
    const phase = time - i * 49;
    const turn = 1 - ease(phase, 455, 970);
    const release = ease(time - i * 16, 1860, 2200);
    const spread = 1 - ease(time, 480, 1140);
    ctx.save();
    ctx.globalAlpha = (1 - turn) * (1 - release);
    ctx.translate(left + advance / 2 + (i - 3) * 7 * spread, -22 + 28 * turn + release * 9);
    if (turn > 0) {
      ctx.fillStyle = gradient(ctx, 0, -78 + turn * 80, 0, -33 + turn * 80, [
        [0, dark ? '#59eaca' : '#009287'],
        [.82, dark ? '#edfffa' : '#0a3636'],
        [1, dark ? '#edfffa' : '#0a3636']
      ]);
    }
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

  // A shallow, bevelled side on each of the three pieces. Project the
  // original paths at successive depths while the face turns towards us.
  const silhouette = new Path2D();
  for (const piece of [head, beak, fold, tail, wing]) silhouette.addPath(piece);

  return function frame(ctx, w, h, time, dark, target) {
    const title = Math.min(w * .139, h * .13, 66);
    const mark = title * 2.17;
    const pull = 1 - ease(time, -45, 870);
    const seat = ease(time, 300, 930);
    const zoom = 1 + .13 * ease(time, 1660, 2230);
    const land = ease(time, 2060, duration);
    const fade = ease(time, 2120, 2570);
    const size = mark * zoom * Math.pow(2.98, pull);
    const y = h / 2 - title * .68 * seat * zoom;
    const x = w / 2 + mark * .17 * Math.sin(Math.PI * pull);

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.globalAlpha = 1 - fade;
    ctx.fillStyle = dark ? '#0b191d' : '#fafbf8';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    wordmark(ctx, w / 2, y + (mark / 2 + title * .99) * zoom, title * zoom, time, dark);

    ctx.save();
    ctx.globalAlpha = target ? 1 : 1 - fade;
    ctx.translate(mix(x, target?.x ?? x, land), mix(y, target?.y ?? y, land));
    const scale = mix(size, target?.size ?? size * 1.64, land) / 976;
    ctx.scale(scale, scale);
    const yaw = 1.08 * pull;
    ctx.rotate(-.23 * pull);
    ctx.transform(Math.cos(yaw), .11 * Math.sin(yaw), 0, 1, 0, 0);
    ctx.translate(-627, -641);
    if (pull > .008) {
      const side = 55 * Math.tan(yaw);
      ctx.save();
      ctx.fillStyle = gradient(ctx, 590, 200, 660, 1084, [
        [0, '#20bcad'], [.22, '#004e59'], [.49, '#008475'], [.69, '#6ceac3'], [1, '#006661']
      ]);
      ctx.translate(-side, 0);
      const slices = Math.ceil(side * scale * Math.cos(yaw));
      for (let i = 0; i < slices; i++) {
        ctx.fill(silhouette);
        ctx.translate(side / slices, 0);
      }
      ctx.restore();
    }
    // Keep the travelling reflection inside the silhouette. Its falloff
    // follows the bend in the wing, then fades as the camera settles.
    const light = ease(time, 30, 1010);
    const sweep = mix(-100, 1410, light);
    const sheen = gradient(ctx, sweep - 250, 440, sweep + 170, 630,
      [[0, '#f4fffe00'], [.4, '#f4fffe14'], [.62, '#f4fffe94'], [.72, '#f4fffe24'], [1, '#f4fffe00']]);
    const rim = gradient(ctx, 300, 320, 830, 1010,
      [[0, '#ffffff80'], [.45, '#edfffc38'], [.7, '#ffffff00'], [1, '#00323755']]);
    function paint(path, fill, sculpt = false) {
      ctx.fillStyle = fill;
      ctx.fill(path);
      if (sculpt) {
        ctx.save();
        ctx.clip(path);
        ctx.strokeStyle = rim;
        ctx.lineWidth = 6 + 9 * pull;
        ctx.stroke(path);
        ctx.globalAlpha = .1;
        ctx.lineWidth = 22;
        ctx.stroke(path);
        ctx.restore();
      }
      if (light < 1) {
        ctx.fillStyle = sheen;
        ctx.fill(path);
      }
    }
    const teal = gradient(ctx, 566, 220, 1030, 815,
      [[0, dark ? '#56dcca' : '#079691'], [.64, dark ? '#25aeaf' : '#007978'], [1, dark ? '#12737b' : '#004d56']]);
    paint(head, teal, true);
    paint(beak, teal);
    paint(fold, teal);
    // Recess the tail under the leading edge of the wing.
    paint(tail, gradient(ctx, 728, 794, 817, 1030,
      [[0, '#12a881'], [.45, dark ? '#72e8b0' : '#56da9b'], [1, dark ? '#aef4be' : '#95e9ad']]), true);
    const enamel = ctx.createRadialGradient(451 + 90 * pull, 520, 18, 458, 514, 518);
    enamel.addColorStop(0, dark ? '#81f6ce' : '#26dbb3');
    enamel.addColorStop(.54, dark ? '#36dab7' : '#00b89e');
    enamel.addColorStop(1, dark ? '#0da499' : '#00837e');
    paint(wing, enamel, true);

    if (target?.image?.naturalWidth && land > .75) {
      // Match the real header artwork, including its own light/dark colour scheme.
      ctx.globalAlpha = ease(land, .75, 1);
      ctx.drawImage(target.image, 139, 153, 976, 976);
    }
    ctx.restore();
  };
}
