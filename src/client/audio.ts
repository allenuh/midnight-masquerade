import bankUrl from './assets/masquerade.ogg?url';
import { clips, type Clip } from './sound-bank.js';
import { createMusic, type MusicScreen } from './music.js';
import type { Mixer } from './sound-events.js';
import type { VolumeControl } from './volume.js';

type Voice = {
  source: AudioBufferSourceNode;
  level: GainNode;
  balance: StereoPannerNode;
  gain: number;
  pan: number;
};

// The gain of each volume turned all the way up.
const FULL = { music: .4, sounds: .65 };

// One decode for the whole match. No fetch or decode on a gameplay event.
export function createMixer(volume: VolumeControl) {
  let context: AudioContext | undefined;
  let effects: GainNode;
  let music: ReturnType<typeof createMusic> | undefined;
  let musicScreen: MusicScreen | null = null;
  let revealed = false;
  function updateHint() {
    volume.autoplayBlocked(revealed && !!musicScreen && volume.level('music') > 0 && context?.state === 'suspended');
  }
  let bank: AudioBuffer | undefined;
  const loops = new Map<string, Voice>();
  const shots = new Set<Voice>();
  const last = new Map<Clip, number>();
  const gain = (kind: keyof typeof FULL) => volume.level(kind) / 100 * FULL[kind];
  volume.onChange = () => {
    if (context) effects.gain.setTargetAtTime(gain('sounds'), context.currentTime, .012);
    music?.setVolume(gain('music'));
    updateHint();
  };
  // Let go of the sounds' volume and hear one at it.
  volume.onSet = kind => { if (kind === 'sounds') mix.play('button/press', .86); };

  const bytes = fetch(bankUrl).then(response => {
    if (response.ok) return response.arrayBuffer();
    throw Error('Audio bank unavailable');
  }).catch(() => { volume.unavailable(); });
  // Join links may open without a user gesture. Keep listening until the browser allows playback.
  function unlock(event?: Event) {
    if (!context) {
      try {
        context = new AudioContext({ latencyHint: 'interactive' });
        effects = context.createGain();
        effects.gain.value = gain('sounds');
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -5;
        limiter.knee.value = 5;
        limiter.ratio.value = 16;
        limiter.attack.value = .002;
        limiter.release.value = .18;
        limiter.connect(effects).connect(context.destination);
        music = createMusic(context, context.destination);
        music.setVolume(gain('music'));
        context.onstatechange = updateHint;
        if (revealed) music.show(musicScreen);
        const ctx = context;
        void bytes.then(async data => {
          if (data && ctx.state !== 'closed') bank = await ctx.decodeAudioData(data);
        }).catch(volume.unavailable);
        output = limiter;
      } catch { volume.unavailable(); return; }
    }
    if ((revealed || event) && context.state === 'suspended') void context.resume().catch(updateHint);
  }
  let output: AudioNode;
  // Decode while the opening cover is up. Browsers that block autoplay will
  // keep the audio clock paused until a gesture resumes it.
  unlock();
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
      if (!context || !bank || context.state !== 'running' || document.hidden || !volume.level('sounds') || gain < .01) return;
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
      if (gain < .01 || !bank || context?.state !== 'running' || document.hidden || !volume.level('sounds')) {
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
    else if (revealed) unlock();
    music?.sync();
  }
  document.addEventListener('visibilitychange', visibility);
  return {
    mix,
    reveal() {
      revealed = true;
      unlock();
      music?.show(musicScreen);
      updateHint();
    },
    showMusic(screen: MusicScreen | null) {
      musicScreen = screen;
      if (revealed) music?.show(screen);
      updateHint();
    },
    ready: () => !!bank && context?.state === 'running' && !document.hidden && volume.level('sounds') > 0,
    dispose() {
      mix.reset();
      music?.dispose();
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      window.removeEventListener('click', unlock, true);
      document.removeEventListener('visibilitychange', visibility);
      void context?.close();
    },
  };
}
