export class EmailCodeError extends Error {}

function check(error) {
  if (!error) return;
  const issue = error.errors?.[0] || error;
  const messages = {
    form_code_incorrect: 'That code is incorrect. Try again.',
    verification_expired: 'This code has expired. Request a new one.',
    verification_failed: 'Request a new verification code and try again.',
    too_many_requests: 'Please wait a minute before requesting another code.',
    dev_daily_email_recipient_limit_exceeded: 'The development email limit has been reached.',
    captcha_invalid: 'Complete the verification check and try again.',
  };
  throw new EmailCodeError(messages[issue.code] || issue.longMessage || issue.message || 'Email verification failed. Please try again.');
}

export async function startEmailCode(clerk, signIn, identifier, resend) {
  if (!resend) {
    // Previous, interrupted exchanges must never skip a new email challenge.
    if (clerk.session) await clerk.signOut(() => {}, { sessionId: clerk.session.id });
    check((await signIn.create({ identifier, signUpIfMissing: true })).error);
  }
  check((await signIn.emailCode.sendCode()).error);
}

export async function finishEmailCode(signIn, signUp, code) {
  const { error } = await signIn.emailCode.verifyCode({ code });
  let attempt = signIn;
  // Clerk discloses whether a new account is needed only after email verification.
  if (error?.errors?.[0]?.code === 'sign_up_if_missing_transfer') {
    check((await signUp.create({ transfer: true })).error);
    attempt = signUp;
  } else check(error);
  if (attempt.status !== 'complete') throw new EmailCodeError('Verification is incomplete. Please start again.');
  let token;
  const finalized = await attempt.finalize({
    navigate: async ({ session }) => {
      if (session && !session.currentTask) token = await session.getToken();
    }
  });
  check(finalized?.error);
  if (!token) throw new EmailCodeError('Could not confirm your email. Please start again.');
  return { clerkToken: token };
}
