import bankUrl from './assets/masquerade.ogg?url';
import { clips, type Clip } from './sound-bank.js';
import type { Mixer } from './sound-events.js';

type Voice = {
  source: AudioBufferSourceNode;
  level: GainNode;
  balance: StereoPannerNode;
  gain: number;
  pan: number;
};

// One decode for the whole match. No fetch or decode on a gameplay event.
export function createMixer(button: HTMLButtonElement, slider: HTMLInputElement) {
  let context: AudioContext | undefined;
  let master: GainNode;
  let bank: AudioBuffer | undefined;
  const loops = new Map<string, Voice>();
  const shots = new Set<Voice>();
  const last = new Map<Clip, number>();
  let volume = 65;
  let muted = false;
  try {
    const saved = JSON.parse(localStorage.getItem('game-audio') ?? '{}');
    if (Number.isFinite(saved.volume) && saved.volume > 0 && saved.volume <= 100) volume = saved.volume;
    muted = saved.muted === true;
  } catch { /* Device settings are optional. */ }

  function controls() {
    slider.value = String(muted ? 0 : volume);
    button.title = muted ? 'Unmute game' : 'Mute game';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(muted));
    if (context) master.gain.setTargetAtTime(muted ? 0 : volume / 100, context.currentTime, .012);
    try { localStorage.setItem('game-audio', JSON.stringify({ volume, muted })); } catch { /* Private browsing. */ }
  }
  controls();
  button.onclick = () => { muted = !muted; controls(); button.blur(); };
  slider.oninput = () => {
    muted = +slider.value === 0;
    if (!muted) volume = +slider.value;
    controls();
  };
  slider.onpointerup = () => slider.blur();

  function unavailable() {
    button.disabled = slider.disabled = true;
    button.title = 'Game audio unavailable';
    button.setAttribute('aria-label', button.title);
  }
  const bytes = fetch(bankUrl).then(response => {
    if (response.ok) return response.arrayBuffer();
    throw Error('Audio bank unavailable');
  }).catch(() => { unavailable(); });
  // Join links may open without a user gesture. Keep listening until the browser allows playback.
  function unlock() {
    if (!context) {
      try {
        context = new AudioContext({ latencyHint: 'interactive' });
        master = context.createGain();
        master.gain.value = muted ? 0 : volume / 100;
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -5;
        limiter.knee.value = 5;
        limiter.ratio.value = 16;
        limiter.attack.value = .002;
        limiter.release.value = .18;
        limiter.connect(master).connect(context.destination);
        const ctx = context;
        void bytes.then(async data => {
          if (data && ctx.state !== 'closed') bank = await ctx.decodeAudioData(data);
        }).catch(unavailable);
        output = limiter;
      } catch { unavailable(); return; }
    }
    if (context.state === 'suspended') void context.resume().catch(() => {});
  }
  let output: AudioNode;
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('click', unlock, true);

  function start(id: Clip, gain: number, pan: number, loop: boolean, delay = 0): Voice {
    const ctx = context!;
    const source = ctx.createBufferSource();
    const level = ctx.createGain();
    const balance = ctx.createStereoPanner();
    source.buffer = bank!;
    balance.pan.value = pan;
    const at = ctx.currentTime + delay;
    const [offset, duration] = clips[id];
    source.connect(level).connect(balance).connect(output);
    const voice = { source, level, balance, gain, pan };
    source.onended = () => {
      shots.delete(voice);
      source.disconnect();
      level.disconnect();
      balance.disconnect();
    };
    if (loop) {
      level.gain.value = 0;
      level.gain.setTargetAtTime(gain, at, .045);
      source.loop = true;
      source.loopStart = offset;
      source.loopEnd = offset + duration;
      source.start(at, offset);
    } else {
      level.gain.value = gain;
      source.start(at, offset, duration);
    }
    return voice;
  }

  function fade(voice: Voice) {
    const now = voice.source.context.currentTime;
    voice.level.gain.cancelScheduledValues(now);
    voice.level.gain.setTargetAtTime(0, now, .013);
    voice.source.stop(now + .07);
  }
  const mix: Mixer = {
    play(id, gain, pan = 0, delay = 0) {
      if (!context || !bank || context.state !== 'running' || document.hidden || muted || gain < .01) return;
      const now = context.currentTime;
      // Coalesce simultaneous contacts and rapid threshold chatter.
      const gap = id.startsWith('fear/') ? .85 : id === 'vision/lit' ? .35 : .055;
      if (now - (last.get(id) ?? -Infinity) < gap) return;
      last.set(id, now);
      if (shots.size >= 24) {
        const oldest = shots.values().next().value!;
        shots.delete(oldest);
        fade(oldest);
      }
      shots.add(start(id, gain, pan, false, delay));
    },
    loop(id, gain, pan = 0, key = id) {
      const voice = loops.get(key);
      if (gain < .01 || !bank || context?.state !== 'running' || document.hidden || muted) {
        if (voice) { fade(voice); loops.delete(key); }
      } else if (!voice) {
        loops.set(key, start(id, gain, pan, true));
      } else {
        const now = context.currentTime;
        if (Math.abs(voice.gain - gain) > .005) {
          voice.level.gain.setTargetAtTime(gain, now, .04);
          voice.gain = gain;
        }
        if (Math.abs(voice.pan - pan) > .01) {
          voice.balance.pan.setTargetAtTime(pan, now, .04);
          voice.pan = pan;
        }
      }
    },
    stopLoops() {
      loops.forEach(fade);
      loops.clear();
    },
    reset() {
      mix.stopLoops();
      shots.forEach(fade);
      shots.clear();
      last.clear();
    },
  };
  function visibility() {
    if (document.hidden) mix.reset();
  }
  document.addEventListener('visibilitychange', visibility);
  return {
    mix,
    ready: () => !!bank && context?.state === 'running' && !document.hidden && !muted,
    dispose() {
      mix.reset();
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      window.removeEventListener('click', unlock, true);
      document.removeEventListener('visibilitychange', visibility);
      void context?.close();
    },
  };
}
