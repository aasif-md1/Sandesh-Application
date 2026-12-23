// The tab holds ciphertext only. A reload also needs this browser's key and a live session.
export const idleLimit = 5 * 60 * 1000;
const ticket = 'sandesh:tab:v1';
const activity = 'sandesh:activity:v1';
let generation = 0;

export function clearTab() {
  generation++;
  try {
    window.sessionStorage.removeItem(ticket);
    window.sessionStorage.removeItem(activity);
  } catch { /* Storage disabled. */ }
}

export function touchTab() {
  const time = Date.now();
  try { window.sessionStorage.setItem(activity, String(time)); } catch { /* Use in-memory timer. */ }
  return time;
}

export function lastActivity() {
  try {
    const time = Number(window.sessionStorage.getItem(activity));
    if (time > 0 && time <= Date.now()) return time;
  } catch { /* No stored deadline. */ }
  return 0;
}

// Prevent a pending password change from re-enabling resume after lock or logout.
export function tabWriter() {
  const start = generation;
  return value => {
    if (start !== generation) return;
    try {
      window.sessionStorage.setItem(ticket, JSON.stringify(value));
      touchTab();
    } catch { clearTab(); }
  };
}

export function readTab() {
  return JSON.parse(window.sessionStorage.getItem(ticket));
}
