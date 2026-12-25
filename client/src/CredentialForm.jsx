import {useId, useLayoutEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {CircleAlert} from 'lucide-react';
import './credentials.css';

export function CredentialWarning({children,id}) {
  if (!children) return null;
  return <span id={id} className="credential-warning" role="alert">
    <CircleAlert size={17} aria-hidden="true"/><span>{children}</span>
  </span>;
}

function fieldIssue(input) {
  const {id, name, value, minLength, maxLength} = input;
  if (id==='username') return 'Use 3–20 letters, numbers or underscores for your username.';
  if (id==='email') return 'Enter a Gmail address ending in @gmail.com.';
  if (input.inputMode==='numeric') return 'Enter all 6 digits of your PIN.';
  if (name==='recovery') return 'Enter your saved Sandesh recovery key.';
  if (!value) {
    if (name==='confirmation') return 'Enter your new password again.';
    if (name==='current' || name==='previous') return 'Enter your current password.';
    return 'Enter your Sandesh password.';
  }
  if (minLength>0 && value.length<minLength) return 'Use at least '+minLength+' characters for your password.';
  if (maxLength>0 && value.length>maxLength) return 'Use at most '+maxLength+' characters.';
  return 'Check this field and try again.';
}

// Keep the native validity constraints, but place Sandesh feedback next to the
// first invalid control. Autofill and programmatic values also get length checks.
export function CredentialForm({clearError,onSubmit,children,...props}) {
  const [issue,setIssue]=useState(null);
  const id=useId();
  useLayoutEffect(()=>{
    if (!issue) return;
    const {input}=issue;
    input.setAttribute('aria-invalid','true');
    input.setAttribute('aria-describedby',id);
    input.focus();
    return ()=>{
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    };
  },[issue,id]);
  const clear=()=>{
    if (issue) setIssue(null);
    clearError?.();
  };
  function submit(e) {
    e.preventDefault();
    clear();
    const form=e.currentTarget;
    for (const input of form.querySelectorAll('input:enabled')) {
      if (!input.willValidate) continue;
      const length=input.value.length;
      let message;
      if (!input.validity.valid || (length && (length<input.minLength || (input.maxLength>=0 && length>input.maxLength)))) {
        message=fieldIssue(input);
      } else if (input.name==='confirmation' || input.name==='repeat') {
        const original=form.elements.namedItem('replacement') || form.elements.namedItem('devicePassword') || form.elements.namedItem('next');
        if (original && original.value!==input.value) message=input.name==='repeat' ? 'PINs don’t match. Try again.' : 'Passwords don’t match. Try again.';
      }
      if (message) return setIssue({input,message});
    }
    onSubmit(e);
  }
  return <form {...props} noValidate onInput={clear} onSubmit={submit}>
    {children}
    {issue && createPortal(<CredentialWarning id={id}>{issue.message}</CredentialWarning>,
      issue.input.closest('.auth-input,.lbl') || issue.input.parentElement)}
  </form>;
}
