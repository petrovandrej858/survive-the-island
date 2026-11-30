import { app } from './state.ts';

// Ambient sound synthesized with WebAudio: no audio files to ship. Off until the viewer turns it on
// (browsers block audio before a click anyway).
export const sound = { on: false };

let ctx: AudioContext | null = null;
let master: GainNode, rain: GainNode, noise: AudioBuffer;
let lastSeen = ''; // newest log entry already handled
const key = (l?: { t: number; text: string }) => (l ? `${l.t}|${l.text}` : '');

function init() {
  ctx = new AudioContext();
  master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

  // waves: low rumble that swells every ~10 s
  const waves = ctx.createGain(); waves.gain.value = 0.12;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.1;
  const depth = ctx.createGain(); depth.gain.value = 0.1;
  lfo.connect(depth).connect(waves.gain); lfo.start();
  loop(lowpass(420)).connect(waves).connect(master);

  rain = ctx.createGain(); rain.gain.value = 0;
  loop(filter('highpass', 1400)).connect(rain).connect(master);

  lastSeen = key(app.sim.log.at(-1));
  setInterval(tick, 100);
}

const filter = (type: BiquadFilterType, f: number) => { const b = ctx!.createBiquadFilter(); b.type = type; b.frequency.value = f; return b; };
const lowpass = (f: number) => filter('lowpass', f);
function loop(through: BiquadFilterNode) {
  const src = ctx!.createBufferSource(); src.buffer = noise; src.loop = true;
  src.connect(through); src.start();
  return through;
}

function crackle() {
  const t = ctx!.currentTime, src = ctx!.createBufferSource(), g = ctx!.createGain();
  src.buffer = noise; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
  src.connect(filter('bandpass', 1800 + Math.random() * 1500)).connect(g).connect(master);
  src.start(t, Math.random(), 0.05);
}

function chime(notes: number[], vol = 0.12) {
  const t = ctx!.currentTime;
  notes.forEach((f, i) => {
    const o = ctx!.createOscillator(), g = ctx!.createGain();
    o.type = 'triangle'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t + i * 0.12); g.gain.linearRampToValueAtTime(vol, t + i * 0.12 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.12 + 0.9);
    o.connect(g).connect(master); o.start(t + i * 0.12); o.stop(t + i * 0.12 + 1);
  });
}

function tick() {
  const s = app.sim;
  if (!sound.on || s.paused) { lastSeen = key(s.log.at(-1)); return; }
  rain.gain.setTargetAtTime(s.hasEvent('storm') ? 0.18 : 0, ctx!.currentTime, 0.8);
  if (s.fireLit && s.isNight && Math.random() < 0.25) crackle();
  // match by content: the log is capped, and a sync from the server replaces every entry object
  const fresh = s.log.slice(s.log.findLastIndex(l => key(l) === lastSeen) + 1);
  lastSeen = key(s.log.at(-1));
  const kinds = new Set(fresh.slice(-3).map(l => l.kind));
  if (kinds.has('event') || kinds.has('vote')) chime([523, 659, 784]);
  else if (kinds.has('warn')) chime([330, 262], 0.1);
  else if (kinds.has('social')) chime([880], 0.04);
}

export function toggleSound() {
  if (!ctx) init();
  sound.on = !sound.on;
  void ctx!.resume();
  master.gain.setTargetAtTime(sound.on ? 0.7 : 0, ctx!.currentTime, 0.3);
}
