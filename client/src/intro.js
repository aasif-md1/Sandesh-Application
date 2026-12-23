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

function wordmark(ctx, x, y, size, time, dark) {
  if (time < 635 || time >= 1950) return;
  ctx.save();
  ctx.font = titleFont;
  ctx.fillStyle = dark ? '#edfffa' : '#0a3636';
  const letters = [...'Sandesh'];
  const widths = letters.map(c => ctx.measureText(c).width);
  const space = -3.55;
  const width = widths.reduce((a, b) => a + b) + space * (letters.length - 1);
  ctx.translate(x, y);
  ctx.scale(size / 64, size / 64);
  let left = -width / 2;
  letters.forEach((c, i) => {
    // Open from the centre, close from the edges.
    const distance = Math.abs(i - 3);
    const enter = ease(time - distance * 55, 635, 1045);
    const leave = ease(time + distance * 28, 1750, 1950);
    const rise = 1 - enter;
    ctx.save();
    ctx.globalAlpha = enter * (1 - leave);
    ctx.translate(left + widths[i] / 2 + (i - 3) * (5 * rise + 2 * leave), 24 * rise - 13 * leave);
    ctx.transform(1, 0, (i - 3) * .09 * rise, 1 - .39 * rise - .13 * leave, 0, 0);
    ctx.fillText(c, -widths[i] / 2, 0);
    ctx.restore();
    left += widths[i] + space;
  });
  ctx.restore();
}

export function createIntro(svg) {
  const [head, beak, fold, tail, wing] = Array.from(
    svg.matchAll(/\sd="([^"]+)"/g), match => new Path2D(match[1])
  );
  if (!wing) throw new Error('Missing Sandesh logo paths');

  return function frame(ctx, w, h, time, dark) {
    const title = Math.min(w * .144, h * .129, 68);
    const mark = Math.min(title * 2.06, h * .32);
    const settle = ease(time, 0, 880);
    const seat = ease(time, 470, 1120);
    const depart = ease(time, 1770, duration);
    const pull = 1 - settle;
    const zoom = Math.pow(Math.max(w / 390, h / 196) * 976 / mark, depart);
    const scale = mark / 976 * zoom * Math.pow(Math.max(w / 500, h / 520) * 976 / mark, pull);
    const centerY = h / 2 - title * .65 * seat * (1 - depart);
    const focusX = 627 + 113 * pull - 32 * depart;
    const focusY = 641 + 12 * pull + 45 * depart;
    ctx.fillStyle = dark ? '#0b191d' : '#fafbf8';
    ctx.fillRect(0, 0, w, h);
    wordmark(ctx, w / 2, centerY + mark / 2 + title * .96, title, time, dark);

    ctx.save();
    ctx.translate(w / 2, centerY);
    ctx.scale(scale, scale);
    ctx.rotate(-.45 * pull + .19 * depart);
    ctx.translate(-focusX, -focusY);

    // Light travels across the three original colour fields as they settle.
    const light = ease(time, 90, 1460);
    const sweep = mix(30, 1430, light);
    const sheen = gradient(ctx, sweep - 275, 400, sweep + 96, 550,
      [[0, '#ffffff00'], [.58, '#e5fff93d'], [1, '#ffffff00']]);
    const rim = gradient(ctx, 300, 320, 830, 1010,
      [[0, '#ffffff94'], [.54, '#edfffc33'], [.78, '#ffffff00'], [1, '#00323755']]);
    function paint(path, fill, sculpt = false) {
      ctx.fillStyle = fill;
      ctx.fill(path);
      if (sculpt) {
        ctx.save();
        ctx.clip(path);
        ctx.strokeStyle = rim;
        ctx.lineWidth = 7;
        ctx.stroke(path);
        ctx.globalAlpha = .13;
        ctx.lineWidth = 32;
        ctx.stroke(path);
        ctx.restore();
      }
      if (light < 1) {
        ctx.fillStyle = sheen;
        ctx.fill(path);
      }
    }
    const teal = gradient(ctx, 566, 220, 1030, 815,
      [[0, dark ? '#54d6c5' : '#079691'], [.64, dark ? '#27b3b1' : '#007978'], [1, dark ? '#118588' : '#004d56']]);
    paint(head, teal, true);
    paint(beak, teal);
    paint(fold, teal);
    paint(tail, gradient(ctx, 815, 711, 577, 1110,
      [[0, '#21b68a'], [.6, dark ? '#91edbb' : '#6cde9c'], [1, dark ? '#acefb5' : '#95e8a8']]), true);
    paint(wing, gradient(ctx, 290, 563, 525, 946,
      [[0, dark ? '#81f6ce' : '#20d9ae'], [.53, dark ? '#39d8b8' : '#00b89e'], [1, '#008f88']]), true);

    // The wing becomes a window onto the real app already mounted underneath.
    if (depart > .2) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = ease(depart, .2, .72);
      ctx.fillStyle = '#000';
      ctx.fill(wing);
    }
    ctx.restore();
  };
}
