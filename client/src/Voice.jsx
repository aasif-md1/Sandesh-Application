import { useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, Trash2, SendHorizontal, Square, ChevronLeft, ChevronUp, LockKeyhole } from 'lucide-react';
import { wave, voiceGesture, voiceRelease } from './voiceGesture.js';
import './voice.css';
import { validateVoice } from './crypto.js';

const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const formats = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
const closeMic = stream => stream?.getTracks().forEach(track => track.stop());

const microphone = () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } });

function Bars({ samples, progress = 0 }) {
  return <span className="voice-bars" aria-hidden="true">
    {samples.map((height,i) => <i key={i} className={i < samples.length*progress ? 'played' : ''}
      style={{height:3+Math.min(100, height)*.22}}/>)}
  </span>;
}

export function VoiceButton({ disabled, notify, onStart, onReady, recording, cancel }) {
  const pointer = useRef(null);
  const controls = useRef(null);
  const [locked,setLocked] = useState(false);
  const [offset,setOffset] = useState({x:0,y:0});
  const reset = () => { pointer.current = null; setOffset({x:0,y:0}); };
  const discard = () => { reset(); controls.current?.abort(); cancel(); };
  const start = e => {
    if (recording || disabled || (e && (!e.isPrimary || e.button !== 0))) return;
    reset();
    setLocked(!e);
    if (e) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      pointer.current = {id:e.pointerId, x:e.clientX, y:e.clientY};
    }
    onStart();
  };
  const move = e => {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId) return;
    const x = e.clientX - p.x, y = e.clientY - p.y;
    const gesture = voiceGesture(x,y,window.innerWidth);
    if (gesture === 'cancel') { discard(); return; }
    if (gesture === 'lock') { reset(); setLocked(true); return; }
    setOffset({x:Math.max(-90,Math.min(0,x)), y:Math.max(-70,Math.min(0,y))});
  };
  const end = e => {
    move(e);
    if (pointer.current?.id !== e.pointerId) return;
    reset();
    if (!controls.current?.release()) {
      discard();
      notify('Hold to record. Slide up to lock.');
    }
  };
  const interrupt = e => { if (pointer.current?.id === e.pointerId) discard(); };
  useEffect(() => {
    if (!recording) { reset(); return; }
    const escape = e => { if (e.key === 'Escape') discard(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [recording]);
  return <>
    {recording && <VoiceRecorder controls={controls} locked={locked} cancel={discard}
      onReady={(clip,send) => {reset();onReady(clip,send);}} notify={notify} offset={offset}/>}
    <button className="send hold-voice" type="button" title="Hold to record · Slide up to lock"
      aria-label="Hold to record voice message" disabled={disabled} tabIndex={recording ? -1 : 0}
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={interrupt}
      onLostPointerCapture={interrupt} onContextMenu={e => e.preventDefault()}
      onClick={e => { if (!e.detail && !recording) start(); }}
      style={recording ? {visibility:locked?'hidden':'visible',transform:'translate('+offset.x+'px,'+offset.y+'px) scale(1.17)'} : undefined}>
      <Mic size={20}/>
    </button>
  </>;
}

export function VoiceRecorder({ onReady, cancel, notify, source = microphone, controls, locked = true, offset = {x:0,y:0} }) {
  const [phase, setPhase] = useState('request');
  const [seconds, setSeconds] = useState(0);
  const capture = useRef(null);
  const envelope = useRef([]);
  const [samples, setSamples] = useState([]);
  const stop = (send = false) => {
    const c = capture.current;
    if (!c || c.recorder.state === 'inactive') return;
    if (c.recorder.state === 'recording') c.elapsed += performance.now() - c.since;
    c.send = send === true && !document.hidden && c.elapsed >= 450;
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
    if (controls) controls.current = {
      abort() { gone = true; release(); },
      release() {
        const c = capture.current;
        if (!c || c.recorder.state !== 'recording' || document.hidden ||
            voiceRelease('hold', performance.now() - c.since) !== 'send') return false;
        stop(true);
        return true;
      }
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
      try { recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: mimeType.includes('opus') ? 24000 : 40000 }); }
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
        if (c.elapsed < 450) return fail('Hold the microphone a little longer.');
        if (!size) return fail('No sound captured. Try recording again.');
        if (size > 1940000) return fail('Try a shorter voice note.');
        const reader = new FileReader();
        reader.onerror = () => fail('Could not open this recording.');
        reader.onload = () => {
          if (gone) return;
          const voice = { data: reader.result, seconds: Math.max(1, Math.min(120, Math.round(c.elapsed / 1000))) };
          voice.wave = wave(envelope.current);
          try { validateVoice(voice); onReady(voice, c.send && !document.hidden); }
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
          const level = Math.min(100, Math.round(100 * Math.sqrt((Math.max(...samples) - Math.min(...samples)) / 150)));
          envelope.current.push(level);
          setSamples(envelope.current.slice(-26));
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
      if (controls) controls.current = null;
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
  const active = phase === 'recording' || phase === 'paused';
  return <div className={'record-line ' + (locked ? 'locked' : 'holding')} role="group" aria-label="Voice recording">
    {locked && <button className="ib" onClick={cancel} aria-label="Discard recording"><Trash2 size={20}/></button>}
    <span className={'voice-timer ' + phase} role="status"><Mic size={16}/>{active ? clock(seconds) :
      phase === 'request' ? 'Mic…' : 'Saving…'}</span>
    {locked ? active && <>
      <Bars samples={samples} progress={1}/>
      <button className="ib" onClick={toggle} aria-label={phase === 'paused' ? 'Resume recording' : 'Pause recording'}>
        {phase === 'paused' ? <Play size={19}/> : <Pause size={19}/>}
      </button>
      <button className="ib" onClick={() => stop(false)} aria-label="Stop and preview"><Square size={16} fill="currentColor"/></button>
      <button className="send" onClick={() => stop(true)} aria-label="Send recording"><SendHorizontal size={20}/></button>
    </> : <>
      <span className="slide-cancel" style={{ transform:'translateX('+offset.x*.35+'px)' }}>
        <ChevronLeft size={17}/> Slide to cancel
      </span>
      <span className="slide-lock" style={{transform:'translateY('+offset.y*.5+'px)'}}>
        <LockKeyhole size={17}/><ChevronUp size={16}/>
      </span>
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
  const peaks = wave(voice.wave);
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
      <Bars samples={peaks.length ? peaks : Array(36).fill(12)} progress={time/duration}/>
      <input aria-label="Seek voice note" type="range" min={0} max={duration} step="0.1" value={time}
        onChange={e => { player.current.currentTime = Number(e.target.value); setTime(Number(e.target.value)); }} />
      <small><Mic size={12}/> {clock(time || Math.ceil(duration))}</small>
    </div>
    <button className="rate" aria-label={'Playback speed ' + rate + ' times'} onClick={() => {
      const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
      player.current.playbackRate = next;
      setRate(next);
    }}>{rate}×</button>
  </div>;
}
