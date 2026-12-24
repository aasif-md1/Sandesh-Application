// A single camera move, measured in the original sandesh.svg coordinates.
export const duration = 2540;
export const titleFont = '740 64px "Bricolage Grotesque Variable", sans-serif';

function ease(time, start, end) {
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

// Ease the type in and out with zero velocity and acceleration at rest.
function settle(value, start, end) {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * t * (10 + t * (6 * t - 15));
}

const name = 'Sandesh';
function wordmark(ctx, w, y, size, focus, opacity, dark) {
  if (opacity <= 0) return;
  ctx.save();
  ctx.font = titleFont;
  ctx.fillStyle = dark ? '#edfffa' : '#0a3636';
  const widths = Array.from(name, c => ctx.measureText(c).width);
  const space = -2.8 + 3.6 * (1 - focus);
  if (focus < .94 && 'filter' in ctx) {
    const blur = (1 - focus) ** 2 * size * .032 * ctx.getTransform().a;
    if (blur > .15) ctx.filter = 'blur(' + blur + 'px)';
  }
  const width = widths.reduce((a, b) => a + b) + space * (name.length - 1);
  // Fade before the outer letters reach either edge on narrow screens.
  ctx.globalAlpha = opacity * (1 - ease(width * size / 64, w * .83, w * .99));
  ctx.translate(w / 2, y);
  ctx.scale(size / 64, size / 64);
  let left = -width / 2;
  for (let i = 0; i < name.length; i++) {
    ctx.fillText(name[i], left, 0);
    left += widths[i] + space;
  }
  ctx.restore();
}

export function createIntro(svg) {
  const [head, beak, fold, tail, wing] = Array.from(
    svg.matchAll(/\sd="([^"]+)"/g), match => new Path2D(match[1])
  );
  if (!wing) throw new Error('Missing Sandesh logo paths');

  return function frame(ctx, w, h, time, dark) {
    const font = Math.min(w * .139, h * .13, 66);
    const rest = font * 2.17 / 976;
    // Use logarithmic scale so equal moments travel equal ratios on a
    // portrait phone and a wide desktop. Ease into a brief, legible hold.
    const retreat = 1 - ease(time, -80, 930);
    const pull = retreat * (.62 + .38 * retreat);
    const push = ease(time, 1610, duration);
    const start = Math.max(w / 508, h / 525);
    const end = Math.max(w / 320, h / 164);
    const scale = rest * Math.pow(start / rest, pull) * Math.pow(end / rest, push);
    const focus = settle(time, 535, 1100);
    const centerY = h / 2 - font * .68 * ease(time, 355, 925) * (1 - push);
    const focusX = 627 + 104 * pull - 25 * push;
    const focusY = 641 + 15 * pull + 59 * push;
    ctx.fillStyle = dark ? '#0b191d' : '#fafbf8';
    ctx.fillRect(0, 0, w, h);

    // Let the name rise into place on its own curve while the bird pulls
    // back. Once settled, the two leave as a single, centred lockup.
    const zoom = push ? scale / rest : 1;
    const baseline = push ? centerY + font * 2.075 * zoom
      : centerY + font * (2.075 + .72 * (scale / rest - 1) + .12 * (1 - focus));
    const opacity = settle(time, 600, 980) * (1 - settle(zoom, 1.04, 1.69));
    wordmark(ctx, w, baseline, font * zoom * (.965 + .035 * focus), focus, opacity, dark);

    ctx.save();
    ctx.translate(w / 2, centerY);
    ctx.scale(scale, scale);
    ctx.translate(-focusX, -focusY);

    // Colour stays flat at rest. During the close-up a band of adjoining
    // teal and mint tones crosses the same paths, with no extra shapes.
    const wash = (base, accent) => {
      if (!retreat) return base;
      const offset = 1220 * (1 - retreat);
      const ink = ctx.createLinearGradient(240 + offset, 440, 1080 + offset, 850);
      ink.addColorStop(0, base);
      ink.addColorStop(.52, accent);
      ink.addColorStop(1, base);
      return ink;
    };
    ctx.fillStyle = dark ? wash('#30bbb8', '#49d7c0') : wash('#007978', '#009a92');
    ctx.fill(head);
    ctx.fill(beak);
    ctx.fill(fold);
    ctx.fillStyle = dark ? wash('#91edbb', '#b1f3c5') : wash('#6cde9c', '#96e9a0');
    ctx.fill(tail);
    ctx.fillStyle = dark ? wash('#39d8b8', '#64f1bf') : wash('#00b89e', '#17d4a7');
    ctx.fill(wing);

    // The zoom finishes inside the wing. Cut through its exact silhouette
    // so the last frames expose the live app without a second screen.
    if (push > .29) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = ease(push, .29, .64);
      ctx.fillStyle = '#000';
      ctx.fill(wing);
    }
    ctx.restore();
  };
}
