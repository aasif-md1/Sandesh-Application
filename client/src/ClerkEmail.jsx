import { ClerkProvider, ClerkFailed, ClerkLoaded, ClerkLoading, useClerk, useSignIn, useSignUp } from '@clerk/react';
import { AuthForm, LoginStatus } from './Auth.jsx';
import { startEmailCode, finishEmailCode } from './clerkFlow.js';

function ConnectedForm(props) {
  const clerk = useClerk();
  const { signIn } = useSignIn();
  const { signUp } = useSignUp();
  const provider = {
    send: (email, resend) => startEmailCode(clerk, signIn, email, resend),
    verify: code => finishEmailCode(signIn, signUp, code),
  };
  return <AuthForm {...props} provider={provider}/>;
}

export default function ClerkEmail({ publishableKey, ...props }) {
  return <ClerkProvider publishableKey={publishableKey} telemetry={false}>
    <ClerkLoading><LoginStatus onSignIn={() => props.setMode('password')}/></ClerkLoading>
    <ClerkFailed><LoginStatus failed onSignIn={() => props.setMode('password')}/></ClerkFailed>
    <ClerkLoaded><ConnectedForm {...props}/></ClerkLoaded>
  </ClerkProvider>;
}
