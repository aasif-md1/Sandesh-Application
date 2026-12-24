// Resolve diagonal movements once, using the dominant axis. A locked
// recording no longer follows the finger that started it.
export function voiceGesture(x, y, width = 360) {
  const left = Math.max(0, -x);
  const up = Math.max(0, -y);
  const distance = Math.min(92, Math.max(58, width * .21));
  if (left >= distance && left >= up) return 'cancel';
  if (up >= 70 && up > left) return 'lock';
  return 'hold';
}

export function voiceRelease(phase, duration) {
  if (phase !== 'hold') return 'ignore';
  return duration >= 450 ? 'send' : 'discard';
}

// A bounded amplitude envelope, carried only inside the encrypted voice note.
export function wave(samples, count = 36) {
  if (!Array.isArray(samples) || !samples.length || samples.length > 1500) return [];
  return Array.from({length:count}, (_, i) => {
    const start = Math.floor(i * samples.length / count);
    const end = Math.ceil((i + 1) * samples.length / count);
    const peak = Math.max(0, ...samples.slice(start,end).filter(Number.isFinite));
    return Math.min(100,Math.round(peak));
  });
}
