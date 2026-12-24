// Store normalized edits instead of keeping a full bitmap for each undo step.
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

export function cropBox(box, handle, dx, dy) {
  let { x, y, w, h } = box;
  if (handle === 'move') return { x: clamp(x + dx, 0, 1 - w), y: clamp(y + dy, 0, 1 - h), w, h };
  if (handle.includes('l')) { const end = x + w; x = clamp(x + dx, 0, end - .09); w = end - x; }
  if (handle.includes('r')) w = clamp(w + dx, .09, 1 - x);
  if (handle.includes('t')) { const end = y + h; y = clamp(y + dy, 0, end - .09); h = end - y; }
  if (handle.includes('b')) h = clamp(h + dy, .09, 1 - y);
  return { x, y, w, h };
}

export function aspectBox(width, height, aspect) {
  const ratio = aspect * height / width;
  const w = Math.min(1, ratio), h = Math.min(1, 1 / ratio);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

export function ink(ctx, points, color, weight) {
  const { width, height } = ctx.canvas;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, Math.min(width, height) * weight);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(points[0].x * width, points[0].y * height);
  for (const { x, y } of points) ctx.lineTo(x * width, y * height);
  ctx.stroke();
}

export function renderPhoto(canvas, image, edits) {
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const temp = document.createElement('canvas');
  for (const op of edits) {
    const { width: w, height: h } = canvas;
    if (op.type === 'pen') {
      ink(ctx, op.points, op.color, op.weight);
      continue;
    }
    if (op.type === 'text') {
      ctx.save();
      ctx.fillStyle = op.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold ' + Math.max(1, Math.min(w, h) * op.size) + 'px sans-serif';
      ctx.shadowColor = '#0009';
      ctx.shadowBlur = Math.min(w,h) * .012;
      ctx.fillText(op.value, op.x * w, op.y * h, w * .94);
      ctx.restore();
      continue;
    }
    temp.width = w;
    temp.height = h;
    temp.getContext('2d').drawImage(canvas, 0, 0);
    const crop = op.type === 'crop';
    const turn = op.type === 'rotate';
    canvas.width = turn ? h : crop ? Math.max(1, Math.round(op.w * w)) : w;
    canvas.height = turn ? w : crop ? Math.max(1, Math.round(op.h * h)) : h;
    ctx.save();
    if (turn) { ctx.translate(h, 0); ctx.rotate(Math.PI / 2); }
    if (op.type === 'mirror') { ctx.translate(w, 0); ctx.scale(-1, 1); }
    if (op.type === 'filter') ctx.filter = op.value;
    if (crop) ctx.drawImage(temp, op.x*w, op.y*h, op.w*w, op.h*h, 0, 0, canvas.width, canvas.height);
    else ctx.drawImage(temp, 0, 0);
    ctx.restore();
  }
  temp.width = temp.height = 0;
}
