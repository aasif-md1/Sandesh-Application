import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Clock3, Loader2, Pencil, RotateCw, ShieldCheck } from 'lucide-react';

const seconds = until => Math.max(0, Math.ceil((until - Date.now()) / 1000));
const clock = n => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
const digits = text => text.replace(/\D/g, '').slice(0, 6);

function Letter() {
  return <svg className="otp-letter" viewBox="0 0 152 112" fill="none" aria-hidden="true">
    <ellipse cx="76" cy="100" rx="39" ry="4" fill="currentColor" opacity=".1"/>
    <g transform="rotate(-7 76 57)">
      <path fill="#007978" d="M33 44 69 15Q76 9 83 15L119 44V85H33Z"/>
      <rect x="43" y="22" width="66" height="62" rx="7" fill="#fffaf0" stroke="#decbad" strokeWidth="1.2"/>
      <path d="M54 34h17" stroke="#e5ad65" strokeWidth="3" strokeLinecap="round"/>
      {[56,64,72,80,88,96].map(x => <circle key={x} cx={x} cy="45" r="2.4" fill="#007978"/>)}
      <path d="M33 44 76 73 119 44V87Q119 94 112 94H40Q33 94 33 87Z" fill="#0bb79e"/>
      <path d="M34 90 70 64Q76 60 82 64L118 90Q117 94 112 94H40Q35 94 34 90Z" fill="#008785"/>
      <path d="M34 90 70 64Q76 60 82 64L118 90" stroke="#48d6b5" strokeWidth="1.5"/>
    </g>
    <circle cx="111" cy="78" r="17" fill="#95ecc0" stroke="var(--panel)" strokeWidth="4"/>
    <path d="m105 78 4 4 8-9" stroke="#065854" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M22 24v10m-5-5h10m99-14v8m-4-4h8" stroke="#e69c44" strokeWidth="2.5" strokeLinecap="round"/>
    <circle cx="17" cy="77" r="3" fill="#67c9b0"/><circle cx="138" cy="52" r="2" fill="#039a91"/>
  </svg>;
}

// One native field keeps SMS/email autofill, selection, paste and keyboard navigation intact.
export default function CodeForm({ email, delivery, onEdit, onResend, onVerify, busy, error, clearError, recovery }) {
  const input = useRef(null);
  const [otp, setOtp] = useState('');
  const [selection, setSelection] = useState([0,0]);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick(i => i + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (error && !busy) input.current?.select();
  }, [error, busy]);
  const remaining = seconds(delivery.expires);
  const wait = seconds(delivery.retry);
  const [start, end] = selection;
  function change(value, cursor) {
    if (error) clearError();
    setOtp(digits(value));
    setSelection([cursor, cursor]);
  }

  return <div className="verify-panel">
    <Letter/>
    <header className="authcard-head">
      <h2>{recovery ? 'Verify your email' : 'Check your Gmail'}</h2>
      <p>Enter the 6-digit code we sent to</p>
      <button className="otp-address" type="button" disabled={busy} onClick={onEdit} aria-label={'Edit email address, ' + email}>
        <span>{email}</span><Pencil size={14}/>
      </button>
    </header>
    <form onSubmit={e => { e.preventDefault(); if (!busy && remaining && otp.length === 6) onVerify({ otp }); }}>
      <div>
        <div className="otp-meta">
          <label htmlFor="otp">Verification code</label>
          <span className={remaining < 31 ? 'ending' : ''}><Clock3 size={14}/>{remaining ? clock(remaining) : 'Expired'}</span>
        </div>
        <div className={'code-boxes' + (error ? ' invalid' : '')}>
          {Array.from({ length: 6 }, (_, i) => {
            const active = start === end ? i === Math.min(start,5) : i >= start && i < end;
            return <span key={i} className={(active ? 'active ' : '') + (otp[i] ? 'filled' : '')} aria-hidden="true">{otp[i]}</span>;
          })}
          <input ref={input} id="otp" type="text" dir="ltr" inputMode="numeric" autoComplete="one-time-code"
            autoFocus required pattern="[0-9]{6}" disabled={busy || !remaining}
            aria-invalid={!!error} value={otp}
            onSelect={e => setSelection([e.target.selectionStart,e.target.selectionEnd])}
            onChange={e => change(e.target.value, digits(e.target.value.slice(0,e.target.selectionStart)).length)}
            onPaste={e => {
              const next = digits(e.clipboardData.getData('text'));
              if (next.length === 6) { e.preventDefault(); change(next,6); }
            }}
            onClick={e => {
              const el = e.currentTarget;
              const bounds = el.getBoundingClientRect();
              const index = Math.max(0, Math.min(otp.length, Math.floor(6 * (e.clientX - bounds.left) / bounds.width)));
              el.setSelectionRange(index, Math.min(index + 1, otp.length));
              setSelection([el.selectionStart,el.selectionEnd]);
            }}/>
        </div>
      </div>
      {error && <p className="err" role="alert">{error}</p>}
      {!remaining && <p className="auth-note" role="status">This code expired. Request a new one below.</p>}
      <button className="cta" disabled={busy || otp.length !== 6 || !remaining}>
        {busy ? <Loader2 className="spin" size={19} aria-label="Please wait"/> : <>{recovery ? 'Verify and reset' : 'Verify and continue'} <ArrowRight size={18}/></>}
      </button>
      <div className="otp-resend">Didn’t get it?
        <button type="button" disabled={busy || !!wait} onClick={onResend}>
          {wait ? 'Resend in ' + clock(wait) : <><RotateCw size={14}/>Resend code</>}
        </button>
      </div>
    </form>
    <p className="auth-hint"><ShieldCheck size={16}/>Keep this code private. Never share it.</p>
  </div>;
}
