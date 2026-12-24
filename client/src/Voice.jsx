import { useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, Trash2, Volume2, Check } from 'lucide-react';
import { validateVoice } from './crypto.js';

const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const formats = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
const closeMic = stream => stream?.getTracks().forEach(track => track.stop());

const microphone = () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } });

export function VoiceRecorder({ onReady, cancel, notify, source = microphone }) {
  const [phase, setPhase] = useState('request');
  const [seconds, setSeconds] = useState(0);
  const capture = useRef(null);
  const [level, setLevel] = useState(0);
  const stop = () => {
    const c = capture.current;
    if (!c || c.recorder.state === 'inactive') return;
    if (c.recorder.state === 'recording') c.elapsed += performance.now() - c.since;
    c.recorder.stop();
    closeMic(c.stream);
    setPhase('processing');
  };
  useEffect(() => {
    let gone = false, timer, stream, meter, context, samples;
    const release = () => {
      clearInterval(timer);
      closeMic(stream);
      if (context) context.close().catch(() => {});
      context = null;
    };
    const fail = message => {
      if (gone) return;
      gone = true;
      release();
      notify(message);
      cancel();
    };
    async function begin() {
      if ((source === microphone && !navigator.mediaDevices?.getUserMedia) || !window.MediaRecorder) return fail('Voice recording needs a supported browser and HTTPS.');
      const mimeType = formats.find(f => MediaRecorder.isTypeSupported(f));
      if (!mimeType) return fail('This browser has no supported voice recording format.');
      stream = await source();
      if (gone) return closeMic(stream);
      // A system permission prompt can temporarily hide the WebView.
      // Never start a capture while the app is actually in the background.
      if (document.hidden) return fail('Return to the chat and tap the microphone again.');
      let recorder;
      try { recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 48000 }); }
      catch { recorder = new MediaRecorder(stream, { mimeType }); }
      try {
        context = new AudioContext();
        const input = context.createMediaStreamSource(stream);
        meter = context.createAnalyser();
        meter.fftSize = 256;
        samples = new Uint8Array(meter.fftSize);
        input.connect(meter);
        context.resume().catch(() => {});
      } catch { meter = null; }
      const chunks = [];
      let size = 0;
      const c = capture.current = { recorder, stream, elapsed: 0, since: performance.now() };
      recorder.ondataavailable = e => {
        if (gone || !e.data.size) return;
        size += e.data.size;
        chunks.push(e.data);
        if (size > 1800000) stop();
      };
      recorder.onerror = () => fail('Recording interrupted. Please try again.');
      recorder.onstop = () => {
        release();
        if (gone) return;
        if (!size) return fail('No sound captured. Try recording again.');
        if (size > 1940000) return fail('Try a shorter voice note.');
        const reader = new FileReader();
        reader.onerror = () => fail('Could not open this recording.');
        reader.onload = () => {
          if (gone) return;
          const voice = { data: reader.result, seconds: Math.max(1, Math.min(120, Math.round(c.elapsed / 1000))) };
          try { validateVoice(voice); onReady(voice); }
          catch { fail('Could not read this recording. Try a different browser.'); }
        };
        reader.readAsDataURL(new Blob(chunks, { type: mimeType.split(';')[0] }));
      };
      stream.getAudioTracks()[0]?.addEventListener('ended', stop);
      recorder.start(500);
      setPhase('recording');
      timer = setInterval(() => {
        if (recorder.state !== 'recording') return;
        const duration = (c.elapsed + performance.now() - c.since) / 1000;
        if (meter) {
          meter.getByteTimeDomainData(samples);
          setLevel(Math.min(1, (Math.max(...samples) - Math.min(...samples)) / 84));
        }
        setSeconds(Math.min(120, duration));
        if (duration >= 120) stop();
      }, 100);
    }
    begin().catch(e => fail(e.name === 'NotAllowedError' ? 'Allow microphone access in app or site settings, then tap the mic again.' : 'Microphone unavailable. Check the device and try again.'));
    const hide = () => {
      if (document.hidden && capture.current) stop();
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', hide);
      const recorder = capture.current?.recorder;
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      release();
    };
  }, []);
  const toggle = () => {
    const c = capture.current;
    if (c.recorder.state === 'recording') {
      c.elapsed += performance.now() - c.since;
      c.recorder.pause();
      c.stream.getAudioTracks().forEach(t => { t.enabled = false; });
      setPhase('paused');
    } else if (c.recorder.state === 'paused') {
      c.since = performance.now();
      c.stream.getAudioTracks().forEach(t => { t.enabled = true; });
      c.recorder.resume();
      setPhase('recording');
    }
  };
  return <div className="record-line" onKeyDown={e => { if (e.key === 'Escape') cancel(); }}>
    <button className="ib" autoFocus onClick={cancel} aria-label="Discard recording"><Trash2 size={19} /></button>
    <Mic size={17} className={phase === 'recording' ? 'live-mic' : ''} />
    <span role="status">{{request: 'Waiting for mic…', processing: 'Preparing…', recording: 'Recording', paused: 'Paused'}[phase]}</span>
    {['paused','recording'].includes(phase) && <>
      <span className="mic-meter" aria-hidden="true">{[.36,.7,1,.56,.88,.4].map((h,i) =>
        <i key={i} style={{height: 3 + (phase === 'recording' ? level * h * 22 : 0)}} />)}</span>
      <span>{clock(seconds)}</span>
      <button className="ib" onClick={toggle} aria-label={phase === 'paused' ? 'Resume recording' : 'Pause recording'}>
        {phase === 'paused' ? <Play size={18} /> : <Pause size={18} />}
      </button>
      <button className="send" onClick={stop} aria-label="Stop and preview"><Check size={21} /></button>
    </>}
  </div>;
}

export function VoicePlayer({ voice }) {
  const player = useRef();
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [rate, setRate] = useState(1);
  const [failed, setFailed] = useState(false);
  const [duration, setDuration] = useState(voice.seconds);
  const play = () => {
    if (playing) return player.current.pause();
    document.querySelectorAll('audio').forEach(a => { if (a !== player.current) a.pause(); });
    player.current.play().catch(() => setFailed(true));
  };
  if (failed) return <button className="text-btn" onClick={() => setFailed(false)}>Audio unavailable · Retry</button>;
  return <div className="voice-player">
    <audio ref={player} src={voice.data} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onEnded={() => setTime(0)} onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
      onDurationChange={e => {
        const d = e.currentTarget.duration;
        if (Number.isFinite(d) && d > 0) setDuration(d);
      }} />
    <button className="voice-toggle" aria-label={playing ? 'Pause voice note' : 'Play voice note'} onClick={play}>
      {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
    </button>
    <div className="voice-track">
      <input aria-label="Seek voice note" type="range" min={0} max={duration} step="0.1" value={time}
        onChange={e => { player.current.currentTime = Number(e.target.value); setTime(Number(e.target.value)); }} />
      <small><Volume2 size={12} /> {clock(time || Math.ceil(duration))}</small>
    </div>
    <button className="rate" aria-label={'Playback speed ' + rate + ' times'} onClick={() => {
      const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
      player.current.playbackRate = next;
      setRate(next);
    }}>{rate}×</button>
  </div>;
}
