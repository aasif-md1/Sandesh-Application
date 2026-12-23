// Local Vite component fixture. No account, microphone, network or backend needed.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { VoiceRecorder, VoicePlayer } from '../src/Voice.jsx';
import '../src/styles.css';
import '../src/messaging.css';

function Fixture() {
  const [stream, setStream] = useState(null);
  const [voice, setVoice] = useState(null);
  const [message, setMessage] = useState('Ready');
  const begin = () => {
    const context = new AudioContext();
    const source = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0.015;
    const target = context.createMediaStreamDestination();
    source.connect(gain).connect(target);
    source.start();
    setVoice(null);
    setStream({ context, target });
  };
  const finish = clip => {
    setMessage(stream.target.stream.getTracks().every(t => t.readyState === 'ended') ? 'Tracks closed' : 'Tracks still active');
    stream.context.close();
    setStream(null);
    setVoice(clip);
  };
  return <div className="boot">
    <h2>Voice note test</h2>
    {stream ? <VoiceRecorder source={async () => stream.target.stream}
      onReady={finish} cancel={() => finish(null)} notify={setMessage} />
      : <><button className="cta" onClick={begin}>Record synthetic tone</button><p>{message}</p></>}
    {voice && <VoicePlayer voice={voice} />}
  </div>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
