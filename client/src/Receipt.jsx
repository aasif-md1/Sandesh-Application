import { receiptLabel } from './receipts.js';

// A posted letter becomes a sealed letter and opens in Sandesh teal.
// Personal notes are saved locally before send, with no remote reader.
export function Receipt({ stage, group }) {
  const label = receiptLabel(stage, group);
  return <svg className={'receipt ' + stage} viewBox="0 0 24 24" width="18" height="18"
    role="img" aria-label={label} fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round">
    <title>{label}</title>
    {stage === 'saved' ? <path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4Z" fill="currentColor" />
    : stage === 'read' ? <>
      <path d="M2 10 11 3a1.7 1.7 0 0 1 2 0l9 7v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z" fill="currentColor" />
      <path d="m2 10 9 6a2 2 0 0 0 2 0l9-6" stroke="var(--out,var(--panel))" />
      <path d="M9 10h6" stroke="var(--out,var(--panel))" />
    </> : <>
      <path d={stage === 'delivered'
        ? 'M10 19H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5'
        : 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z'} />
      <path d="m3 7 8 6a2 2 0 0 0 2 0l8-6" />
      {stage === 'delivered' && <path d="m13.5 18 3 3 6-6" strokeWidth="2.6" />}
    </>}
  </svg>;
}
