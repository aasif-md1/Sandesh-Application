import { useState } from 'react';
import { receiptLabel } from './receipts.js';

// A posted letter becomes a sealed letter and opens in Sandesh teal.
// Personal notes are saved locally before send, with no remote reader.
export function Receipt({ stage, group }) {
  const label = receiptLabel(stage, group);
  // Only animate a live transition. History and the options sheet start at rest.
  const [wasClosed, setWasClosed] = useState(stage === 'sent' || stage === 'delivered');
  const opening = wasClosed && stage === 'read';
  return <svg className={'receipt ' + stage + (opening ? ' opening' : '')} viewBox="0 0 24 24" width="18" height="18"
    role="img" aria-label={label} fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round">
    <title>{label}</title>
    {stage === 'saved' ? <path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4Z" fill="currentColor" />
    : <>
      <path className="envelope-body" d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"
        fill={stage === 'sent' ? 'none' : 'currentColor'} />
      <path className="flap" d="m3 7 8 6a2 2 0 0 0 2 0l8-6"
        fill={stage === 'sent' ? 'none' : 'currentColor'}
        stroke={stage === 'delivered' ? 'var(--out,var(--panel))' : 'currentColor'}
        onAnimationEnd={() => setWasClosed(false)} />
      {stage === 'read' && <g className="letter" stroke="var(--out,var(--panel))">
        <path d="m3 11 8 5a2 2 0 0 0 2 0l8-5" />
        <path d="M9 10h6" />
      </g>}
    </>}
  </svg>;
}
