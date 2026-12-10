// Zero-dependency procedural Web Audio synthesizer for Porsche flat-6 engine,
// turbo blow-off valve, exhaust crackles, rubber drift squeal, blinkers, and impacts.

let audioCtx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
let pinkBuffer: AudioBuffer | null = null;
let unlockHooked = false;

function buildNoiseBuffers(ctx: AudioContext): { white: AudioBuffer; pink: AudioBuffer } {
  const sampleRate = ctx.sampleRate;

  // Short white-noise buffer for sharp transients (impacts, crackles, air-wrench)
  const whiteLen = Math.floor(sampleRate * 0.5);
  const white = ctx.createBuffer(1, whiteLen, sampleRate);
  const wData = white.getChannelData(0);
  for (let i = 0; i < whiteLen; i++) {
    wData[i] = Math.random() * 2 - 1;
  }

  // Long seamless looping pink-noise buffer (Paul Kellet 7-pole filter) for natural tire squeal & blow-off
  const pinkLen = Math.floor(sampleRate * 2.4);
  const pink = ctx.createBuffer(1, pinkLen, sampleRate);
  const pData = pink.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < pinkLen; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    const val = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.12;
    b6 = w * 0.115926;
    pData[i] = Math.max(-0.95, Math.min(0.95, val));
  }
  // Crossfade seam so looping never clicks
  const fade = Math.min(2400, Math.floor(pinkLen * 0.05));
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    pData[i] = pData[i]! * t + pData[pinkLen - fade + i]! * (1 - t);
  }

  return { white, pink };
}

function ensureAudio(): { ctx: AudioContext; noise: AudioBuffer; pink: AudioBuffer } | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;

  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (!unlockHooked) {
    unlockHooked = true;
    const resumeNow = () => {
      if (audioCtx && audioCtx.state === "suspended") {
        void audioCtx.resume().catch(() => {});
      }
    };
    window.addEventListener("pointerdown", resumeNow, { passive: true });
    window.addEventListener("keydown", resumeNow, { passive: true });
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  if ((!noiseBuffer || !pinkBuffer) && audioCtx) {
    const bufs = buildNoiseBuffers(audioCtx);
    noiseBuffer = bufs.white;
    pinkBuffer = bufs.pink;
  }
  return audioCtx && noiseBuffer && pinkBuffer
    ? { ctx: audioCtx, noise: noiseBuffer, pink: pinkBuffer }
    : null;
}

/** Heavy low-frequency thud for hitting solid buildings, trees, or low-speed poles. */
export function playSolidThud(impactSpeed: number): void {
  const audio = ensureAudio();
  if (!audio) return;
  const { ctx, noise } = audio;
  const now = ctx.currentTime;
  const vol = Math.min(0.45, Math.max(0.06, impactSpeed / 30));

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(115, now);
  osc.frequency.exponentialRampToValueAtTime(38, now + 0.14);

  gain.gain.setValueAtTime(vol, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.19);

  // Subtle metallic crunch
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(650, now);
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(vol * 0.45, now);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

  src.connect(filter);
  filter.connect(nGain);
  nGain.connect(ctx.destination);
  src.start(now);
  src.stop(now + 0.13);
}

/** Metallic clang + crisp glass/spark shatter when smashing a streetlamp or sign at >= 40 km/h. */
export function playPoleBreak(speed: number): void {
  const audio = ensureAudio();
  if (!audio) return;
  const { ctx, noise } = audio;
  const now = ctx.currentTime;
  const intensity = Math.min(1, Math.max(0.35, speed / 35));

  const freqs = [285, 620, 1180];
  freqs.forEach((f, idx) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = idx === 0 ? "triangle" : "sine";
    osc.frequency.setValueAtTime(f * (0.95 + Math.random() * 0.1), now);
    osc.frequency.exponentialRampToValueAtTime(f * 0.72, now + 0.32);

    g.gain.setValueAtTime((0.16 * intensity) / (idx + 1), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
  });

  const src = ctx.createBufferSource();
  src.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(2400, now);
  filter.Q.setValueAtTime(1.4, now);

  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.24 * intensity, now);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

  src.connect(filter);
  filter.connect(nGain);
  nGain.connect(ctx.destination);
  src.start(now);
  src.stop(now + 0.24);
}

/** Sharp gunshot-style twin exhaust crackle triggered on high-RPM gear upshifts. */
export function playExhaustBackfire(): void {
  const audio = ensureAudio();
  if (!audio) return;
  const { ctx, noise } = audio;
  const now = ctx.currentTime;

  const fireCrack = (offset: number, amp: number, centerHz: number, punchHz: number) => {
    const t = now + offset;

    // Tight sub-punch (brief cylinder snap, no lingering muddy boom)
    const osc = ctx.createOscillator();
    const oGain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(punchHz, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.048);
    oGain.gain.setValueAtTime(amp * 0.55, t);
    oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    osc.connect(oGain);
    oGain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.06);

    // High-energy sharp gunshot noise crack
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(380, t);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(centerHz, t);
    bp.Q.setValueAtTime(1.35, t);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, t);
    nGain.gain.linearRampToValueAtTime(amp * 1.15, t + 0.003);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.085);

    src.connect(hp);
    hp.connect(bp);
    bp.connect(nGain);
    nGain.connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.095);
  };

  fireCrack(0, 0.3, 1850, 148);
  fireCrack(0.044, 0.21, 2450, 182);
}

/** Subtle compressed-air turbo blow-off hiss when lifting off the throttle at high RPM. */
function triggerTurboBlowOff(rpmNorm: number): void {
  const audio = ensureAudio();
  if (!audio) return;
  const { ctx, pink } = audio;
  const now = ctx.currentTime;
  const amp = 0.07 + Math.max(0, Math.min(1, rpmNorm)) * 0.085;

  const src = ctx.createBufferSource();
  src.buffer = pink;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(3400 + rpmNorm * 950, now);
  bp.frequency.exponentialRampToValueAtTime(1350, now + 0.24);
  bp.Q.setValueAtTime(2.8, now);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.001, now);
  g.gain.linearRampToValueAtTime(amp, now + 0.018);
  g.gain.setValueAtTime(amp * 0.78, now + 0.07);
  g.gain.linearRampToValueAtTime(amp * 0.88, now + 0.11);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.27);

  src.connect(bp);
  bp.connect(g);
  g.connect(ctx.destination);
  src.start(now, Math.random() * 0.6);
  src.stop(now + 0.29);
}

/** Subtle mechanical relay click-clack for turn signals. */
export function playBlinkerTick(on: boolean): void {
  const audio = ensureAudio();
  if (!audio) return;
  const { ctx } = audio;
  const now = ctx.currentTime;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "square";
  osc.frequency.setValueAtTime(on ? 980 : 720, now);
  osc.frequency.exponentialRampToValueAtTime(on ? 420 : 300, now + 0.018);

  gain.gain.setValueAtTime(0.045, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.025);
}

interface EngineAudioNodes {
  master: GainNode;
  lpf: BiquadFilterNode;
  oscFund: OscillatorNode;
  oscSub: OscillatorNode;
  oscHarm: OscillatorNode;
  oscBite: OscillatorNode;
  harmGain: GainNode;
  biteGain: GainNode;
}

let engineNodes: EngineAudioNodes | null = null;
let prevThrottle = 0;
let prevRpm = 900;
let lastBlowOffAt = -10;

/** Continuous smooth Porsche flat-6 boxer engine synthesizer + turbo lift-off blow-off hiss. */
export function updateEngineAudio(
  rpm: number,
  throttle: number,
  gear: number,
  active: boolean,
): void {
  if (!active) {
    if (engineNodes && audioCtx) {
      engineNodes.master.gain.setTargetAtTime(0, audioCtx.currentTime, 0.05);
    }
    prevThrottle = 0;
    return;
  }

  const audio = ensureAudio();
  if (!audio) return;
  const { ctx } = audio;

  if (!engineNodes) {
    const master = ctx.createGain();
    master.gain.value = 0;

    const lpf = ctx.createBiquadFilter();
    lpf.type = "lowpass";
    lpf.frequency.value = 280;
    lpf.Q.value = 2.3;

    // Warm subtle saturation curve via WaveShaper so sawtooth waves sound like exhaust resonance
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * 2 - 1;
      curve[i] = Math.tanh(x * 1.45);
    }
    shaper.curve = curve;

    // 4-stroke flat-6 firing frequency: 3 pulses per crank revolution
    const oscFund = ctx.createOscillator();
    oscFund.type = "sawtooth";
    oscFund.frequency.value = 46;
    const fundGain = ctx.createGain();
    fundGain.gain.value = 0.56;

    const oscSub = ctx.createOscillator();
    oscSub.type = "triangle";
    oscSub.frequency.value = 23;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.58;

    const oscHarm = ctx.createOscillator();
    oscHarm.type = "sawtooth";
    oscHarm.frequency.value = 69;
    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.24;

    const oscBite = ctx.createOscillator();
    oscBite.type = "square";
    oscBite.frequency.value = 92;
    const biteGain = ctx.createGain();
    biteGain.gain.value = 0.05;

    oscFund.connect(fundGain);
    oscSub.connect(subGain);
    oscHarm.connect(harmGain);
    oscBite.connect(biteGain);

    fundGain.connect(shaper);
    subGain.connect(shaper);
    harmGain.connect(shaper);
    biteGain.connect(shaper);

    shaper.connect(lpf);
    lpf.connect(master);
    master.connect(ctx.destination);

    oscFund.start();
    oscSub.start();
    oscHarm.start();
    oscBite.start();

    engineNodes = {
      master,
      lpf,
      oscFund,
      oscSub,
      oscHarm,
      oscBite,
      harmGain,
      biteGain,
    };
  }

  const now = ctx.currentTime;
  const clampedRpm = Math.max(850, Math.min(8200, rpm));
  const rpmNorm = (clampedRpm - 900) / (7800 - 900);
  const thrNorm = Math.max(0, Math.min(1, throttle));

  // Flat-6 crank-firing frequency rises smoothly with RPM across all gears & drops immediately on upshift
  const f0 = (clampedRpm / 60) * 3;
  engineNodes.oscFund.frequency.setTargetAtTime(f0, now, 0.028);
  engineNodes.oscSub.frequency.setTargetAtTime(f0 * 0.502, now, 0.028);
  engineNodes.oscHarm.frequency.setTargetAtTime(f0 * 1.497, now, 0.028);
  engineNodes.oscBite.frequency.setTargetAtTime(f0 * 2.004, now, 0.028);

  // Open low-pass intake/exhaust filter naturally with RPM + throttle load
  const cutoff = 210 + rpmNorm * 1380 + thrNorm * 580;
  engineNodes.lpf.frequency.setTargetAtTime(cutoff, now, 0.035);
  engineNodes.lpf.Q.setTargetAtTime(1.8 + thrNorm * 1.3 + rpmNorm * 0.9, now, 0.04);

  // Harmonic induction growl & crisp redline rasp
  engineNodes.harmGain.gain.setTargetAtTime(0.18 + rpmNorm * 0.24 + thrNorm * 0.08, now, 0.04);
  engineNodes.biteGain.gain.setTargetAtTime(0.03 + rpmNorm * rpmNorm * 0.11, now, 0.04);

  const vol = 0.036 + rpmNorm * 0.048 + thrNorm * 0.032;
  engineNodes.master.gain.setTargetAtTime(vol, now, 0.04);

  // Subtle turbo blow-off valve hiss when letting off throttle at high RPM
  if (
    gear >= 1 &&
    prevThrottle > 0.42 &&
    thrNorm < 0.15 &&
    prevRpm > 4100 &&
    now - lastBlowOffAt > 0.55
  ) {
    lastBlowOffAt = now;
    triggerTurboBlowOff(rpmNorm);
  }
  prevThrottle = thrNorm;
  prevRpm = clampedRpm;
}

let screechNodes: {
  gain: GainNode;
  bpLow: BiquadFilterNode;
  bpMid: BiquadFilterNode;
  bpHigh: BiquadFilterNode;
} | null = null;

/** Smoothly modulates continuous filtered pink-noise rubber tire squeal (0..1) while drifting. */
export function updateTireScreech(intensity: number): void {
  const clamped = Math.min(1, Math.max(0, intensity));
  if (!screechNodes && clamped < 0.05) return;

  const audio = ensureAudio();
  if (!audio) return;
  const { ctx, pink } = audio;

  if (!screechNodes) {
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    // Filtered pink-noise rubber friction bands (zero harsh tonal sine whistles)
    const src = ctx.createBufferSource();
    src.buffer = pink;
    src.loop = true;

    const bpLow = ctx.createBiquadFilter();
    bpLow.type = "bandpass";
    bpLow.frequency.value = 760;
    bpLow.Q.value = 2.1;
    const gLow = ctx.createGain();
    gLow.gain.value = 0.52;

    const bpMid = ctx.createBiquadFilter();
    bpMid.type = "bandpass";
    bpMid.frequency.value = 1420;
    bpMid.Q.value = 4.4;
    const gMid = ctx.createGain();
    gMid.gain.value = 0.72;

    const bpHigh = ctx.createBiquadFilter();
    bpHigh.type = "bandpass";
    bpHigh.frequency.value = 2520;
    bpHigh.Q.value = 5.2;
    const gHigh = ctx.createGain();
    gHigh.gain.value = 0.34;

    src.connect(bpLow);
    bpLow.connect(gLow);
    gLow.connect(master);

    src.connect(bpMid);
    bpMid.connect(gMid);
    gMid.connect(master);

    src.connect(bpHigh);
    bpHigh.connect(gHigh);
    gHigh.connect(master);

    src.start();

    screechNodes = { gain: master, bpLow, bpMid, bpHigh };
  }

  const now = ctx.currentTime;
  const targetVol = clamped > 0.05 ? Math.pow(clamped, 1.15) * 0.24 : 0;
  screechNodes.gain.gain.setTargetAtTime(targetVol, now, 0.04);
  if (clamped > 0.05) {
    screechNodes.bpLow.frequency.setTargetAtTime(720 + clamped * 300, now, 0.05);
    screechNodes.bpMid.frequency.setTargetAtTime(1320 + clamped * 540, now, 0.05);
    screechNodes.bpHigh.frequency.setTargetAtTime(2350 + clamped * 720, now, 0.05);
  }
}

/** Subtle electric roll-up door motor hum when entering or exiting the garage. */
export function playGarageDoorSound(opening: boolean): void {
  const audio = ensureAudio();
  if (!audio) return;
  const { ctx } = audio;
  const now = ctx.currentTime;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(opening ? 95 : 135, now);
  osc.frequency.linearRampToValueAtTime(opening ? 145 : 88, now + 0.55);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.08, now + 0.08);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.65);
}

/** Pneumatic air-wrench zip + crisp showroom sparkle chime when repairing/washing the car. */
export function playRepairChime(): void {
  const audio = ensureAudio();
  if (!audio) return;
  const { ctx, noise } = audio;
  const now = ctx.currentTime;

  const src = ctx.createBufferSource();
  src.buffer = noise;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(1950, now);
  bp.Q.setValueAtTime(2.5, now);
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.14, now);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
  src.connect(bp);
  bp.connect(nGain);
  nGain.connect(ctx.destination);
  src.start(now);
  src.stop(now + 0.17);

  [587.33, 880].forEach((freq, idx) => {
    const t = now + 0.12 + idx * 0.08;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.4);
  });
}
