// All distances on the bird are in the original sandesh.svg coordinates.
// Draw vectors at display resolution, including the full-screen close-ups.
export const duration = 2520;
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
const mid = Math.floor(text.length / 2);

function wordmark(ctx, x, y, size, time, dark) {
  if (time < 570 || time >= 1980) return;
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
    // Open from the centre. Keep the natural letterforms through the turn.
    const distance = Math.abs(i - mid);
    const phase = time - distance * 48;
    const rise = 1 - ease(phase, 570, 1030);
    const leave = ease(time + distance * 23, 1760, 1980);
    ctx.save();
    ctx.globalAlpha = ease(phase, 590, 920) * (1 - leave);
    ctx.translate(left + advance / 2 + (i - mid) * (4 * rise + 2 * leave), 22 * rise + 8 * leave);
    ctx.rotate((i - mid) * .05 * rise);
    ctx.fillText(text[i], -advance / 2, 0);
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

  return function frame(ctx, w, h, time, dark) {
    const title = Math.min(w * .139, h * .13, 66);
    const mark = title * 2.17;
    const settle = ease(time, -50, 900);
    const seat = ease(time, 420, 1050);
    const depart = ease(time, 1760, duration);
    // A slight change in scale carries the motion through the reading pause.
    const drift = 1 + .038 * ease(time, 950, 1860);
    const pull = 1 - settle;
    const zoom = Math.pow(Math.max(w / 390, h / 196) * 976 / mark, depart);
    const scale = mark / 976 * drift * zoom * Math.pow(Math.max(w / 500, h / 520) * 976 / mark, pull);
    const centerY = h / 2 - title * .68 * seat * (1 - depart);
    const focusX = 627 + 87 * pull - 32 * depart;
    const focusY = 641 + 18 * pull + 45 * depart;
    ctx.fillStyle = dark ? '#0b191d' : '#fafbf8';
    ctx.fillRect(0, 0, w, h);
    wordmark(ctx, w / 2, centerY + (mark / 2 + title * .99) * drift, title * drift, time, dark);

    ctx.save();
    ctx.translate(w / 2, centerY);
    ctx.scale(scale, scale);
    ctx.rotate(-.38 * pull + .14 * depart);
    ctx.translate(-focusX, -focusY);

    // Keep the travelling reflection inside the silhouette. Its falloff
    // follows the bend in the wing, then fades as the camera settles.
    const light = ease(time, 150, 1390);
    const sweep = mix(-100, 1410, light);
    const sheen = gradient(ctx, sweep - 250, 440, sweep + 170, 630,
      [[0, '#f4fffe00'], [.4, '#f4fffe14'], [.62, '#f4fffe4a'], [.72, '#f4fffe24'], [1, '#f4fffe00']]);
    const rim = gradient(ctx, 300, 320, 830, 1010,
      [[0, '#ffffff80'], [.45, '#edfffc38'], [.7, '#ffffff00'], [1, '#00323755']]);
    function paint(path, fill, sculpt = false) {
      ctx.fillStyle = fill;
      ctx.fill(path);
      if (sculpt) {
        ctx.save();
        ctx.clip(path);
        ctx.strokeStyle = rim;
        ctx.lineWidth = 6;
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

    // Bring the app through the curved edge first, then clear the whole wing.
    if (depart > .18) {
      const edge = mix(1130, -70, ease(depart, .18, .74));
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = gradient(ctx, edge - 130, 560, edge + 130, 804,
        [[0, '#0000'], [.5, '#0008'], [1, '#000']]);
      ctx.fill(wing);
    }
    ctx.restore();
  };
}
