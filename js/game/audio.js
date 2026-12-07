// Gentle procedural audio (no files): aircraft engine sound that only plays when the player is near a plane,
// louder the closer they are, plus vehicles, work, fueling, footsteps and soft UI tones.
// update 20: the background music is gone (no music bus, no scheduler notes, no Settings slider). The vehicle engine is a
// layered rumble (sawtooth + square + sub + filtered noise with a little wobble), footsteps are very faint and follow the walk
// cycle, and fueling has its own pump + flow sound. All of that is on fxBus (the 'Vehicles & work' slider).
// update 21: the engine rumble and the footsteps are about half as loud as in update 20, at the same default slider setting.
// Footsteps should be barely audible. Plane sounds are unchanged.
// update 16: UI and toast cues are soft low tones; new vehicle sounds
// (door, engine start, idle hum) and work sounds (hammer + saw) live on their own bus (fxBus). The aircraft code (setupEngines, update,
// sfxBus) is untouched.
// update 6: iOS-safe unlock. Safari only starts/resumes audio inside a real tap (touchend/click), puts the
// context into 'interrupted' after calls or Siri, and mutes Web Audio with the silent switch unless the page
// is also playing an <audio> element (the silent loop below moves the page to the "playback" audio session).
const SILENT = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';
export class Sound {
  constructor(settings) {
    this.set = settings;
    delete this.set.music;   // update 20: no music
    if (!(this.set.sfx > 0) && this.set.sfx !== 0) this.set.sfx = 0.7;
    if (!(this.set.fx > 0) && this.set.fx !== 0) this.set.fx = 0.7;
    this.ctx = null; this.started = false;
    const tap = () => this.unlock();
    for (const ev of ['touchend', 'click', 'keydown', 'pointerup']) document.addEventListener(ev, tap, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.suspend(); else this.resume(); });
    window.addEventListener('pageshow', () => this.resume());
  }
  get state() { return this.ctx ? this.ctx.state : 'none'; }
  // call from a user gesture; safe to call on every tap
  unlock() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!this.ctx) {
      let ctx;
      try { ctx = new AC({ latencyHint: 'playback' }); } catch (e) { ctx = new AC(); }
      this.ctx = ctx; this.started = true;
      this.master = ctx.createGain(); this.master.connect(ctx.destination);
      this.meter = ctx.createAnalyser(); this.meter.fftSize = 512; this.master.connect(this.meter);
      this.sfxBus = ctx.createGain();
      this.sfxBus.connect(this.master);
      this.fxBus = ctx.createGain(); this.fxBus.connect(this.master);   // update 16: vehicles, work and UI cues
      this.applyVolumes();
      this.setupEngines();
      this.timer = setInterval(() => this.tick(), 200);   // update 20: only the work-sound scheduler (no music)
    }
    const ctx = this.ctx;
    // silent-switch workaround: newer iOS has navigator.audioSession, older ones need a playing <audio> element
    try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (e) { }
    if (!this.set.mute && (!this.tag || this.tag.paused)) {
      try {
        if (!this.tag) { this.tag = new Audio(SILENT); this.tag.loop = true; this.tag.setAttribute('playsinline', ''); this.tag.setAttribute('x-webkit-airplay', 'deny'); this.tag.preload = 'auto'; }
        const pr = this.tag.play(); if (pr && pr.catch) pr.catch(() => { });
      } catch (e) { }
    }
    // old iOS: playing a one-sample silent buffer inside the tap fully wakes the context
    try { const b = ctx.createBuffer(1, 1, 22050), src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination); src.start(0); } catch (e) { }
    if (ctx.state !== 'running') { const pr = ctx.resume(); if (pr && pr.catch) pr.catch(() => { }); }
  }
  // RMS of what is actually going out (used by tests and to confirm sound is flowing)
  level() {
    if (!this.meter) return 0;
    const a = new Float32Array(this.meter.fftSize); this.meter.getFloatTimeDomainData(a);
    let s = 0; for (const v of a) s += v * v; return Math.sqrt(s / a.length);
  }
  applyVolumes() {
    if (!this.ctx) return;
    const on = !this.set.mute;
    this.master.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.1);
    if (!on && this.tag && !this.tag.paused) this.tag.pause();
    this.sfxBus.gain.setTargetAtTime(0.7 * (this.set.sfx ?? 0.7), this.ctx.currentTime, 0.2);
    this.fxBus.gain.setTargetAtTime(0.7 * (this.set.fx ?? 0.7), this.ctx.currentTime, 0.2);
  }
  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); if (this.tag && !this.tag.paused) this.tag.pause(); }
  // resume after the app comes back or an interruption ('suspended' or iOS 'interrupted'); if the browser wants a tap, the next tap does it
  resume() { if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => { }); } }
  // update 20: the 200 ms housekeeping tick (work sounds). The music scheduler that used to live here is gone.
  tick() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    this.workTick();
  }
  // ---- aircraft: a propeller voice (buzzy low hum) and a jet voice (filtered noise whine)
  setupEngines() {
    const ctx = this.ctx;
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // prop
    this.propOsc = ctx.createOscillator(); this.propOsc.type = 'sawtooth'; this.propOsc.frequency.value = 70;
    const pf = ctx.createBiquadFilter(); pf.type = 'lowpass'; pf.frequency.value = 420;
    this.propAM = ctx.createGain(); this.propAM.gain.value = 0.6;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 28; const lfoG = ctx.createGain(); lfoG.gain.value = 0.35; lfo.connect(lfoG); lfoG.connect(this.propAM.gain);
    this.propGain = ctx.createGain(); this.propGain.gain.value = 0;
    this.propOsc.connect(pf); pf.connect(this.propAM); this.propAM.connect(this.propGain); this.propGain.connect(this.sfxBus);
    this.propOsc.start(); lfo.start();
    // jet
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
    this.jetFilt = ctx.createBiquadFilter(); this.jetFilt.type = 'bandpass'; this.jetFilt.frequency.value = 900; this.jetFilt.Q.value = 0.7;
    this.whine = ctx.createOscillator(); this.whine.type = 'sine'; this.whine.frequency.value = 2400; const wg = ctx.createGain(); wg.gain.value = 0.04;
    this.jetGain = ctx.createGain(); this.jetGain.gain.value = 0;
    src.connect(this.jetFilt); this.jetFilt.connect(this.jetGain); this.whine.connect(wg); wg.connect(this.jetGain); this.jetGain.connect(this.sfxBus);
    src.start(); this.whine.start();
  }
  // listener: {x,z}; flights from the sim
  update(listener, flights) {
    if (!this.ctx || this.ctx.state !== 'running' || !listener) return;
    const R = 75;
    let prop = 0, jet = 0, propPitch = 70, jetPitch = 900;
    for (const f of flights) {
      const d = Math.hypot(f.x - listener.x, f.z - listener.z, (f.y || 0) * 0.8);
      if (d > R) continue;
      const level = { parked: 0, pushback: 0.35, taxiIn: 0.45, taxiOut: 0.45, holdShort: 0.4, lineup: 0.6, takeoff: 1, rollout: 0.8, approach: 0.7, inbound: 0.5, holding: 0.5, divert: 0.5 }[f.phase] || 0;
      const v = level * Math.pow(1 - d / R, 2);
      // update 25: business jets use the jet sound (every other plane sounds exactly as before)
      if ((f.cls === 'ga' && !f.biz) || f.cls === 'regional') { if (v > prop) { prop = v; propPitch = (f.cls === 'ga' ? 62 : 48) + (f.spd || 0) * 1.6; } }
      else if (v > jet) { jet = v; jetPitch = 700 + (f.spd || 0) * 30; }
    }
    const t = this.ctx.currentTime;
    this.propGain.gain.setTargetAtTime(prop * 0.5, t, 0.25);
    this.propOsc.frequency.setTargetAtTime(propPitch, t, 0.4);
    this.jetGain.gain.setTargetAtTime(jet * 0.6, t, 0.25);
    this.jetFilt.frequency.setTargetAtTime(jetPitch, t, 0.4);
    this.whine.frequency.setTargetAtTime(jetPitch * 2.6, t, 0.4);
  }

  // ================= update 16: soft low cues, vehicle sounds, work sounds (all on fxBus; every tone is low) =================
  noiseBuf() {
    if (!this._noise) { const ctx = this.ctx, b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this._noise = b; }
    return this._noise;
  }
  // one shaped tone on the fx bus: {f0, f1 (glide), type, at, dur, vol, lp (lowpass Hz), bus}
  tone({ f0, f1 = f0, type = 'sine', at = 0, dur = 0.4, vol = 0.1, lp = 500, bus = null, att = 0.02 }) {
    const ctx = this.ctx; if (!ctx) return null;
    const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    f.type = 'lowpass'; f.frequency.value = lp;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + att); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(f); f.connect(g); g.connect(bus || this.fxBus); o.start(t); o.stop(t + dur + 0.05);
    return o;
  }
  // a low noise puff (door thud, hammer body, saw rasp)
  puff({ at = 0, dur = 0.12, vol = 0.12, lp = 400, hp = 0, bus = null, q = 0.7, type = 'lowpass' }) {
    const ctx = this.ctx; if (!ctx) return null;
    const t = ctx.currentTime + at, src = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    src.buffer = this.noiseBuf(); f.type = type; f.frequency.value = lp; f.Q.value = q;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(f); f.connect(g); g.connect(bus || this.fxBus); src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
    return src;
  }
  // UI and toast cues: soft, low, short. kind: toast | ok | level | bad
  cue(kind = 'toast') {
    if (!this.ctx || this.ctx.state !== 'running' || this.set.mute) return;
    const now = this.ctx.currentTime; if (now - (this._cueAt || -9) < 0.6) return; this._cueAt = now;
    if (kind === 'level') { [130.8, 164.8, 196].forEach((f, i) => this.tone({ f0: f, type: 'triangle', at: i * 0.22, dur: 0.9, vol: 0.1, lp: 520, att: 0.06 })); }
    else if (kind === 'ok') { this.tone({ f0: 174.6, dur: 0.5, vol: 0.09, lp: 420, att: 0.04 }); this.tone({ f0: 220, at: 0.16, dur: 0.6, vol: 0.08, lp: 420, att: 0.04 }); }
    else if (kind === 'bad') this.tone({ f0: 116.5, f1: 98, dur: 0.55, vol: 0.1, lp: 300, att: 0.05 });
    else this.tone({ f0: 196, dur: 0.5, vol: 0.075, lp: 400, att: 0.04 });
  }
  doorThud(at = 0, soft = 1) {
    this.puff({ at, dur: 0.1, vol: 0.14 * soft, lp: 380 });
    this.tone({ f0: 100, f1: 58, at, dur: 0.16, vol: 0.2 * soft, lp: 300, att: 0.005 });
  }
  // call every frame from the game: the vehicle type the local player is driving (null on foot) and its speed.
  // Entering plays door open + close and an engine start, then the idle rumble runs until exit (door again, engine off).
  // update 20: a believable engine: layered sawtooth + square + sub around 40-80 Hz, filtered noise, a firing-pulse
  // tremolo and a slow uneven wobble; pitch, brightness and volume rise with speed; small random irregularity.
  vehicle(type, speed = 0) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const had = this._veh || null;
    if (type && !had) this.vehicleEnter(type);
    else if (!type && had) this.vehicleExit();
    else if (type && this.drive) {
      const d = this.drive, t = this.ctx.currentTime, sp = Math.min(1, Math.abs(speed) / 14);
      if (t < d.ready) return;   // still cranking
      if (t > (d.jitAt || 0)) { d.jit = 1 + (Math.random() - 0.5) * 0.05; d.jitAt = t + 0.12 + Math.random() * 0.35; }   // a slightly uneven idle
      const f = d.base * (1 + sp * 0.95) * d.jit;
      this.engineSet(d, f, d.vol * (1 + sp * 0.85), 240 + sp * 760, 0.18);
    }
  }
  engineSet(d, f, vol, lp, tc) {
    const t = this.ctx.currentTime;
    d.o1.frequency.setTargetAtTime(f, t, tc); d.o2.frequency.setTargetAtTime(f * 2.01, t, tc); d.o3.frequency.setTargetAtTime(f * 0.5, t, tc);
    d.pulse.frequency.setTargetAtTime(f * 0.5, t, tc);   // firing pulses follow the revs
    d.nf.frequency.setTargetAtTime(110 + f * 1.6, t, tc);
    d.filt.frequency.setTargetAtTime(lp, t, tc);
    d.out.gain.setTargetAtTime(vol, t, tc);
  }
  vehicleEnter(type) {
    const ctx = this.ctx; this._veh = type;
    const P = { fuel: [46, 0.0175], ops: [56, 0.015], bag: [62, 0.01], tug: [42, 0.0175], plow: [40, 0.01875], fire: [38, 0.02], followme: [58, 0.01375] }[type] || [50, 0.015];   // update 21b: a quarter of the update-20 volumes
    const base = P[0], vol = P[1];
    this.doorThud(0, 1); this.doorThud(0.42, 0.7);   // open, then close
    const t = ctx.currentTime + 0.75;
    const mk = (type, f) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; };
    const o1 = mk('sawtooth', base), o2 = mk('square', base * 2.01), o3 = mk('sine', base * 0.5);
    const g1 = ctx.createGain(), g2 = ctx.createGain(), g3 = ctx.createGain(); g1.gain.value = 0.55; g2.gain.value = 0.16; g3.gain.value = 0.7;
    const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 240; filt.Q.value = 1.1;
    // filtered noise: the mechanical rattle / exhaust breath
    const ns = ctx.createBufferSource(); ns.buffer = this.noiseBuf(); ns.loop = true;
    const nf = ctx.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 180; nf.Q.value = 0.9;
    const ng = ctx.createGain(); ng.gain.value = 0.35;
    // tremolo: firing pulses (half the base) + a slow, uneven wobble (two non-harmonic LFOs)
    const am = ctx.createGain(); am.gain.value = 0.75;
    const pulse = mk('triangle', base * 0.5), pg = ctx.createGain(); pg.gain.value = 0.22; pulse.connect(pg); pg.connect(am.gain);
    const w1 = mk('sine', 5.3), w2 = mk('sine', 8.7), wg1 = ctx.createGain(), wg2 = ctx.createGain(); wg1.gain.value = 0.08; wg2.gain.value = 0.05;
    w1.connect(wg1); wg1.connect(am.gain); w2.connect(wg2); wg2.connect(am.gain);
    const out = ctx.createGain(); out.gain.value = 0;
    o1.connect(g1); o2.connect(g2); o3.connect(g3); g1.connect(filt); g2.connect(filt); g3.connect(filt);
    ns.connect(nf); nf.connect(ng); ng.connect(filt);
    filt.connect(am); am.connect(out); out.connect(this.fxBus);
    const srcs = [o1, o2, o3, pulse, w1, w2, ns];
    for (const n of srcs) n.start(t);
    // crank: a quick pulsing rise that catches and settles into the idle
    for (const [o, k] of [[o1, 1], [o2, 2.01], [o3, 0.5], [pulse, 0.5]]) { o.frequency.setValueAtTime(base * 0.45 * k, t); o.frequency.exponentialRampToValueAtTime(base * 1.4 * k, t + 0.55); o.frequency.exponentialRampToValueAtTime(base * k, t + 1.0); }
    out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(vol * 1.35, t + 0.15); out.gain.linearRampToValueAtTime(vol, t + 1.0);
    this.drive = { o1, o2, o3, pulse, nf, filt, out, srcs, base, vol, type, ready: t + 1.05, jit: 1 };
    this.puff({ at: 0.75, dur: 0.5, vol: 0.05, lp: 220 });   // a little rumble as it catches
  }
  vehicleExit() {
    const ctx = this.ctx, d = this.drive; this._veh = null; this.drive = null;
    if (d) {
      const t = ctx.currentTime;
      for (const o of [d.o1, d.o2, d.o3, d.pulse]) { o.frequency.cancelScheduledValues(t); o.frequency.setTargetAtTime(o.frequency.value * 0.5, t, 0.12); }
      d.out.gain.cancelScheduledValues(t); d.out.gain.setTargetAtTime(0.0001, t, 0.1);
      for (const n of d.srcs) { try { n.stop(t + 0.5); } catch (e) { } }
    }
    this.doorThud(0.05, 0.9); this.doorThud(0.45, 0.6);
  }
  // update 20: very faint footsteps, one per foot fall. surface: 'soft' (grass / gravel) or 'hard' (pavement / floor)
  step(surface = 'hard') {
    if (!this.ctx || this.ctx.state !== 'running' || this.set.mute) return;
    if (!this.footBus) { this.footBus = this.ctx.createGain(); this.footBus.gain.value = 0.25; this.footBus.connect(this.fxBus); }   // update 21: half of 0.5, barely audible
    const r = () => 0.85 + Math.random() * 0.3, b = this.footBus;
    if (surface === 'soft') {   // a soft crunch: band-passed noise, a hint of low thump
      this.puff({ dur: 0.08 * r(), vol: 0.05 * r(), lp: 900 + Math.random() * 600, q: 0.8, type: 'bandpass', bus: b });
      this.tone({ f0: 85 * r(), f1: 60, dur: 0.07, vol: 0.025, lp: 220, att: 0.004, bus: b });
    } else {   // a low heel tap with a tiny click
      this.tone({ f0: 150 * r(), f1: 95, type: 'triangle', dur: 0.06, vol: 0.04 * r(), lp: 520, att: 0.003, bus: b });
      this.puff({ dur: 0.03, vol: 0.02 * r(), lp: 2400, bus: b });
    }
    this.steps = (this.steps || 0) + 1;
  }
  // update 20: fueling: hose clunk on connect, then a pump hum + liquid flow until fuel(false), then a clunk again
  fuel(on) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    if (on && !this._fuel) {
      const t = ctx.currentTime;
      const bus = ctx.createGain(); bus.gain.value = 0; bus.connect(this.fxBus);
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 92;
      const of = ctx.createBiquadFilter(); of.type = 'lowpass'; of.frequency.value = 260; const og = ctx.createGain(); og.gain.value = 0.35;
      const ns = ctx.createBufferSource(); ns.buffer = this.noiseBuf(); ns.loop = true;
      const nf = ctx.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 650; nf.Q.value = 2.2; const ng = ctx.createGain(); ng.gain.value = 0.9;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 3.1; const lg = ctx.createGain(); lg.gain.value = 180; lfo.connect(lg); lg.connect(nf.frequency);
      o.connect(of); of.connect(og); og.connect(bus); ns.connect(nf); nf.connect(ng); ng.connect(bus);
      o.start(t); ns.start(t); lfo.start(t);
      bus.gain.setValueAtTime(0, t); bus.gain.linearRampToValueAtTime(0.09, t + 0.25);
      this._fuel = { bus, nodes: [o, ns, lfo] };
      this.clunk();
    } else if (!on && this._fuel) {
      const F = this._fuel, t = ctx.currentTime; this._fuel = null;
      F.bus.gain.cancelScheduledValues(t); F.bus.gain.setTargetAtTime(0, t, 0.06);
      for (const n of F.nodes) { try { n.stop(t + 0.4); } catch (e) { } }
      this.clunk();
    }
  }
  get fueling() { return !!this._fuel; }
  clunk() { this.tone({ f0: 230, f1: 140, dur: 0.12, vol: 0.12, lp: 700, att: 0.003 }); this.puff({ dur: 0.05, vol: 0.06, lp: 1200 }); }
  // hammer and saw while preparing work (repairs, construction, storm and weather prep). work(true) starts it, work(false) cuts it.
  work(on) {
    if (!this.ctx) return;
    if (on && !this.working) {
      this.working = true; this._wk = { next: this.ctx.currentTime + 0.05, phase: 'hammer', left: 4, nodes: [] };
      this.workBus = this.ctx.createGain(); this.workBus.gain.value = 1; this.workBus.connect(this.fxBus);
    } else if (!on && this.working) this.workStop();
  }
  workStop() {
    const ctx = this.ctx, w = this._wk, bus = this.workBus; this.working = false; this._wk = null; this.workBus = null;
    if (!bus) return;
    const t = ctx.currentTime; bus.gain.cancelScheduledValues(t); bus.gain.setTargetAtTime(0, t, 0.02);
    if (w) for (const n of w.nodes) { try { n.stop(t + 0.06); } catch (e) { } }
    setTimeout(() => { try { bus.disconnect(); } catch (e) { } }, 300);
  }
  workTick() {
    const ctx = this.ctx; if (!this.working || !this._wk || !ctx || ctx.state !== 'running') return;
    const w = this._wk; if (w.nodes.length > 40) w.nodes = w.nodes.slice(-20);
    while (w.next < ctx.currentTime + 0.4) {
      const at = Math.max(0, w.next - ctx.currentTime);
      if (w.phase === 'hammer') {   // a few knocks: wood body + low tap
        const n1 = this.tone({ f0: 190 + Math.random() * 30, f1: 110, at, dur: 0.11, vol: 0.2, lp: 420, att: 0.003, bus: this.workBus });
        const n2 = this.puff({ at, dur: 0.05, vol: 0.12, lp: 900, bus: this.workBus });
        w.nodes.push(n1, n2); w.left--; w.next += 0.38 + Math.random() * 0.14;
        if (w.left <= 0) { w.phase = 'saw'; w.left = 5; w.next += 0.25; }
      } else {   // saw: slow back-and-forth rasp
        const dur = 0.26;
        const n1 = this.puff({ at, dur, vol: 0.1, lp: 520, hp: 0, q: 1.4, type: 'bandpass', bus: this.workBus });
        const n2 = this.tone({ f0: 96, f1: 88, type: 'sawtooth', at, dur, vol: 0.035, lp: 260, att: 0.05, bus: this.workBus });
        w.nodes.push(n1, n2); w.left--; w.next += 0.3;
        if (w.left <= 0) { w.phase = 'hammer'; w.left = 3 + Math.floor(Math.random() * 3); w.next += 0.35; }
      }
    }
  }
}
