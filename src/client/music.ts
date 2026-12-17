export type MusicScreen = 'title' | 'lobby';

const takes = ['a', 'b', 'c'] as const;
type Take = typeof takes[number];

// Each screen has its own draw. Avoid an immediate repeat when returning in the same tab.
export function chooseTrack(previous?: Take): Take {
  const choices = takes.filter(take => take !== previous);
  return choices[Math.floor(Math.random() * choices.length)];
}

// Music lives outside the effects bank. Only fetch and decode this visit's song.
// A room update, volume change or trip to another tab never changes the selection.
export function createMusic(ctx: AudioContext, output: AudioNode) {
  const last: Partial<Record<MusicScreen, Take>> = {};
  const bus = ctx.createGain();
  bus.connect(output);
  let screen: MusicScreen | null = null;
  let request: AbortController | undefined;
  let playing: { source: AudioBufferSourceNode; fade: GainNode } | undefined;
  let volume = 0;

  function sync() {
    const audible = volume > 0 && !document.hidden;
    bus.gain.setTargetAtTime(audible ? volume : 0, ctx.currentTime, .018);
    if (!screen || !audible || request) return;
    const track = screen + '-' + last[screen];
    const url = new URL(`./assets/music/${track}.ogg`, import.meta.url);
    const { signal } = request = new AbortController();
    void fetch(url, { signal }).then(async response => {
      if (!response.ok) throw Error(response.statusText);
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      // Decoding can't be cancelled and may finish after the player has left.
      if (signal.aborted || ctx.state === 'closed') return;
      const source = ctx.createBufferSource();
      const fade = ctx.createGain();
      source.buffer = buffer;
      source.loop = true;
      fade.gain.setValueAtTime(0, ctx.currentTime);
      fade.gain.linearRampToValueAtTime(1, ctx.currentTime + .6);
      source.connect(fade).connect(bus);
      source.onended = () => { source.disconnect(); fade.disconnect(); };
      source.start();
      playing = { source, fade };
    }).catch(error => {
      if (!signal.aborted) console.warn('Music unavailable', error);
    });
  }

  function show(next: MusicScreen | null) {
    if (next === screen) return;
    request?.abort();
    request = undefined;
    if (playing) {
      const now = ctx.currentTime;
      const { source, fade } = playing;
      const seconds = next ? .5 : .25;
      const gain = fade.gain.value;
      fade.gain.cancelScheduledValues(now);
      fade.gain.setValueAtTime(gain, now);
      fade.gain.linearRampToValueAtTime(0, now + seconds);
      source.stop(now + seconds);
      playing = undefined;
    }
    screen = next;
    if (screen) last[screen] = chooseTrack(last[screen]);
    sync();
  }

  return {
    show,
    setVolume(value: number) { volume = value; sync(); },
    sync,
    dispose() {
      request?.abort();
      playing?.source.stop();
      bus.disconnect();
    },
  };
}
