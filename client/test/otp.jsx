import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthShell } from '../src/Auth.jsx';
import CodeForm from '../src/CodeForm.jsx';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/bricolage-grotesque';
import '../src/styles.css';
import '../src/messaging.css';

function Preview() {
  const [time, setTime] = useState(Date.now);
  const [error, setError] = useState('');
  return <AuthShell verifying>
    <CodeForm key={time} email="preview@example.com" recovery
      delivery={{ expires: time + 300000, retry: time + 60000 }}
      onResend={() => { setError(''); setTime(Date.now()); }}
      onEdit={() => location.assign('/?signin')}
      error={error} clearError={() => setError('')}
      onVerify={() => setError('Preview only. No code was sent.')}/>
  </AuthShell>;
}

if (import.meta.env.DEV) {
  document.documentElement.dataset.accent = 'teal';
  document.documentElement.dataset.theme = new URLSearchParams(location.search).get('preview') === 'dark' ? 'dark' : 'light';
  createRoot(document.getElementById('root')).render(<Preview/>);
}
