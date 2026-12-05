// Motor de áudio acústico procedural (Web Audio API):
// Sintetiza buffers orgânicos de alta resolução (motor Merlin V12, rajadas de canhão,
// mísseis e explosões com atenuação por distância e reverberação do deserto) sem
// dependências externas e sem sonoridade sintética retrô.

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

export function createAudio() {
  let ctx = null;
  let master = null;
  let dryBus = null;
  let wetBus = null;
  let cockpitFilter = null;
  let engineGain = null;
  let engineFilter = null;
  let engineSource = null;
  let windGain = null;
  let windFilter = null;
  let windSource = null;

  let gunBuffers = [];
  let explosionBuffers = [];
  let missileBuffer = null;
  let initialized = false;
  let muted = false;
  let lastGunTime = 0;

  // Gerador determinístico rápido para ruído orgânico consistente
  function makeRng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return (s / 4294967296) * 2 - 1;
    };
  }

  // Filtro passa-baixa de 1 polo simples para moldar buffers na síntese offline
  function onePoleLP(prev, input, cutoff, sr) {
    const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
    return prev + a * (input - prev);
  }

  // Impulso de reverberação aberto para o deserto (cauda quente e seca)
  function buildDesertReverb(ac) {
    const sr = ac.sampleRate;
    const len = Math.floor(sr * 1.35);
    const buf = ac.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      const rng = makeRng(901 + ch * 137);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const env = Math.pow(1 - i / len, 2.6) * (t < 0.03 ? t / 0.03 : 1);
        lp = onePoleLP(lp, rng(), 1450 - t * 750, sr);
        data[i] = lp * env * 0.45;
      }
    }
    const conv = ac.createConvolver();
    conv.buffer = buf;
    return conv;
  }

  // Motor Rolls-Royce Merlin V12 + pá da hélice em loop contínuo sem estalos
  function buildEngineBuffer(ac) {
    const sr = ac.sampleRate;
    const duration = 2.0;
    const len = Math.floor(sr * duration);
    const buf = ac.createBuffer(2, len, sr);
    // Frequência base exata (múltiplo inteiro de 1/duration) para loop perfeito
    const baseHz = 56;
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      const rng = makeRng(4411 + ch * 73);
      let noiseLP = 0;
      let subLP = 0;
      let rawLP = 0;
      const phaseOffset = ch * 0.08;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const p = 2 * Math.PI * baseHz * t + phaseOffset;
        // Pulso assimétrico de combustão (12 cilindros + sub-harmônico das 3 pás da hélice)
        const cylPulse = Math.pow(0.5 + 0.5 * Math.cos(p), 2.6);
        const bank2 = Math.pow(0.5 + 0.5 * Math.cos(p * 1.5 + 0.7), 2.2) * 0.48;
        const propThump = Math.sin(p * 0.5) * 0.58 + Math.sin(p * 0.25) * 0.32;
        const mechGrowl = Math.sin(p * 2.0 + 0.3) * 0.26 + Math.sin(p * 3.0) * 0.14;
        // Ruído turbulento de escape modulado pela pulsação dos cilindros (segredo do realismo)
        const n = rng();
        noiseLP = onePoleLP(noiseLP, n, 420, sr);
        const exhaustRoar = noiseLP * (0.45 + 0.85 * cylPulse);
        // Pequena irregularidade orgânica entre cilindros
        const flutter = 0.92 + 0.08 * Math.sin(2 * Math.PI * 3.0 * t + ch);
        const mixed = (cylPulse * 0.55 + bank2 * 0.35 + propThump * 0.48 + mechGrowl * 0.28 + exhaustRoar * 1.35) * flutter;
        // Saturação suave analógica + filtragem quente
        const shaped = Math.tanh(mixed * 1.15);
        subLP = onePoleLP(subLP, shaped, 780, sr);
        rawLP = onePoleLP(rawLP, subLP, 1100, sr);
        data[i] = rawLP * 0.55;
      }
    }
    return buf;
  }

  // Vento aerodinâmico e fluxo de ar sobre a fuselagem (estéreo descorrelacionado)
  function buildWindBuffer(ac) {
    const sr = ac.sampleRate;
    const len = Math.floor(sr * 2.5);
    const buf = ac.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      const rng = makeRng(7123 + ch * 211);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = rng();
        // Ruído rosa suave
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        const pink = (b0 + b1 + b2 + white * 0.015);
        // Crossfade nas pontas para loop sem emenda
        const edge = Math.min(i / 4000, (len - 1 - i) / 4000, 1);
        data[i] = pink * 0.42 * edge;
      }
    }
    return buf;
  }

  // Disparo de canhão/metralhadora pesada (4 variações orgânicas)
  function buildGunBuffer(ac, seed) {
    const sr = ac.sampleRate;
    const len = Math.floor(sr * 0.26);
    const buf = ac.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    const rng = makeRng(seed);
    let lpBlast = 0;
    let lpTail = 0;
    let punchPhase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const n = rng();
      // 1) Estalo supersônico seco da boca do cano (0..6ms)
      const crackEnv = Math.exp(-t * 320);
      const crack = n * crackEnv * 1.4;
      // 2) Golpe de pressão grave/médio do disparo (0..45ms)
      const punchFreq = 195 * Math.exp(-t * 28) + 52;
      punchPhase += (2 * Math.PI * punchFreq) / sr;
      const punch = Math.sin(punchPhase) * Math.exp(-t * 48) * 0.95;
      // 3) Explosão dos gases (ruído filtrado em grave-médio)
      lpBlast = onePoleLP(lpBlast, n, 950 * Math.exp(-t * 10) + 180, sr);
      const blast = lpBlast * Math.exp(-t * 32) * 1.7;
      // 4) Cauda seca de ar deslocado
      lpTail = onePoleLP(lpTail, n, 420, sr);
      const tail = lpTail * Math.exp(-t * 13) * 0.48;
      // Saturação quente para peso real
      data[i] = Math.tanh((crack + punch + blast + tail) * 1.25) * 0.72;
    }
    return buf;
  }

  // Lançamento de míssil (ignição seca + rugido turbulento do motor-foguete)
  function buildMissileBuffer(ac) {
    const sr = ac.sampleRate;
    const len = Math.floor(sr * 1.25);
    const buf = ac.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    const rng = makeRng(3307);
    let lp1 = 0, lp2 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const n = rng();
      // Estalo inicial da ignição
      const pop = n * Math.exp(-t * 65) * 0.9;
      // Rugido do jato com turbulência
      const attack = Math.min(1, t / 0.045);
      const decay = Math.exp(-Math.max(0, t - 0.12) * 2.5);
      const cutoff = 1600 * Math.exp(-t * 1.1) + 320;
      lp1 = onePoleLP(lp1, n, cutoff, sr);
      lp2 = onePoleLP(lp2, lp1, cutoff * 0.8, sr);
      const hiss = (lp1 - lp2 * 0.45) * attack * decay * 2.1;
      const rumble = lp2 * attack * decay * 1.4;
      data[i] = Math.tanh((pop + hiss + rumble) * 1.1) * 0.68;
    }
    return buf;
  }

  // Explosão cinematográfica pesada (onda de choque + subgrave + bola de fogo + estilhaços)
  function buildExplosionBuffer(ac, seed) {
    const sr = ac.sampleRate;
    const len = Math.floor(sr * 2.5);
    const buf = ac.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      const rng = makeRng(seed + ch * 509);
      let lpLow = 0, lpMid = 0;
      let subPhase = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const n = rng();
        // Onda de choque inicial
        const shock = n * Math.exp(-t * 95) * 1.6;
        // Subgrave sísmico descendente (90 Hz -> 26 Hz)
        const subFreq = 68 * Math.exp(-t * 5.2) + 25;
        subPhase += (2 * Math.PI * subFreq) / sr;
        const subBoom = Math.sin(subPhase) * Math.exp(-t * 3.1) * 1.15;
        // Bola de fogo e detonação profunda
        lpLow = onePoleLP(lpLow, n, 240 * Math.exp(-t * 0.9) + 65, sr);
        const fireLow = lpLow * Math.exp(-t * 1.65) * 3.2;
        // Estrondo médio e detritos rolando
        lpMid = onePoleLP(lpMid, n, 850 * Math.exp(-t * 1.5) + 140, sr);
        const crackleMod = 0.72 + 0.28 * Math.sin(t * 29 + ch * 1.7) * Math.cos(t * 17);
        const debris = lpMid * Math.exp(-t * 2.1) * crackleMod * 1.35;
        data[i] = Math.tanh((shock + subBoom + fireLow + debris) * 1.2) * 0.85;
      }
    }
    return buf;
  }

  function init() {
    if (initialized) {
      if (ctx && ctx.state === 'suspended') ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    ctx = new AudioCtx();
    initialized = true;

    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.78;

    // Compressor suave no master para evitar clipping quando há rajada + explosões
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 14;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;

    // Filtro de acústica de cabine (abafa suavemente os agudos quando dentro do cockpit)
    cockpitFilter = ctx.createBiquadFilter();
    cockpitFilter.type = 'lowpass';
    cockpitFilter.frequency.value = 18000;
    cockpitFilter.Q.value = 0.6;

    dryBus = ctx.createGain();
    dryBus.gain.value = 1.0;

    wetBus = ctx.createGain();
    wetBus.gain.value = 0.24;
    const reverb = buildDesertReverb(ctx);

    dryBus.connect(cockpitFilter);
    wetBus.connect(reverb);
    reverb.connect(cockpitFilter);
    cockpitFilter.connect(comp);
    comp.connect(master);
    master.connect(ctx.destination);

    // Pré-renderiza todos os buffers acústicos (~15 ms uma única vez)
    const engineBuf = buildEngineBuffer(ctx);
    const windBuf = buildWindBuffer(ctx);
    gunBuffers = [101, 202, 303, 404].map(seed => buildGunBuffer(ctx, seed));
    explosionBuffers = [707, 808].map(seed => buildExplosionBuffer(ctx, seed));
    missileBuffer = buildMissileBuffer(ctx);

    // Loop contínuo do motor Merlin V12
    engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 480;
    engineFilter.Q.value = 0.85;

    const engineWarmth = ctx.createBiquadFilter();
    engineWarmth.type = 'lowshelf';
    engineWarmth.frequency.value = 120;
    engineWarmth.gain.value = 4.5;

    engineGain = ctx.createGain();
    engineGain.gain.value = 0.0001;

    engineSource = ctx.createBufferSource();
    engineSource.buffer = engineBuf;
    engineSource.loop = true;
    engineSource.connect(engineWarmth);
    engineWarmth.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(dryBus);
    engineSource.start();

    // Loop contínuo do vento sobre a fuselagem
    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 260;
    windFilter.Q.value = 0.7;

    windGain = ctx.createGain();
    windGain.gain.value = 0.0001;

    windSource = ctx.createBufferSource();
    windSource.buffer = windBuf;
    windSource.loop = true;
    windSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(dryBus);
    windSource.start();
  }

  function update(state) {
    if (!initialized || !ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const active = state.started && !state.paused && !state.crashed;
    const inCockpit = state.camera === 1;

    // Acústica da cabine vs. exterior
    cockpitFilter.frequency.setTargetAtTime(inCockpit ? 4600 : 18000, now, 0.08);

    if (!active) {
      engineGain.gain.setTargetAtTime(0.0001, now, 0.08);
      windGain.gain.setTargetAtTime(0.0001, now, 0.08);
      return;
    }

    const engineRunning = state.fuel > 0 && !state.engineFailed;
    const power = engineRunning ? clamp(state.engine, 0, 1) : 0;
    const speedFactor = clamp(state.airspeed / 95, 0, 1.4);

    // Rotação e timbre do motor Merlin V12
    const targetRate = engineRunning ? 0.58 + power * 1.48 + speedFactor * 0.14 : 0.35 + speedFactor * 0.35;
    const targetEngGain = state.engineFailed ? 0.0001 : engineRunning
      ? (inCockpit ? 0.22 + power * 0.22 : 0.18 + power * 0.26)
      : 0.04 * speedFactor;
    const targetCutoff = inCockpit
      ? 240 + power * 520 + speedFactor * 120
      : 340 + power * 1150 + speedFactor * 220;

    engineSource.playbackRate.setTargetAtTime(targetRate, now, 0.07);
    engineGain.gain.setTargetAtTime(targetEngGain, now, 0.07);
    engineFilter.frequency.setTargetAtTime(targetCutoff, now, 0.07);

    // Fluxo de ar nas asas e cabine
    const targetWindGain = clamp((speedFactor - 0.18) * (inCockpit ? 0.11 : 0.17), 0.0001, 0.22);
    windGain.gain.setTargetAtTime(targetWindGain, now, 0.1);
    windFilter.frequency.setTargetAtTime(160 + speedFactor * 360, now, 0.1);
  }

  function playGun(side = 0, inCockpit = false) {
    if (!initialized || !ctx || ctx.state !== 'running' || muted) return;
    const now = ctx.currentTime;
    if (now - lastGunTime < 0.032) return;
    lastGunTime = now;

    const src = ctx.createBufferSource();
    src.buffer = gunBuffers[Math.floor(Math.random() * gunBuffers.length)];
    src.playbackRate.value = 0.94 + Math.random() * 0.12;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = inCockpit ? 2900 : 6200;

    const gain = ctx.createGain();
    gain.gain.value = inCockpit ? 0.34 : 0.42;

    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) pan.pan.value = clamp(side * 0.26, -0.4, 0.4);

    src.connect(filter);
    filter.connect(gain);
    if (pan) {
      gain.connect(pan);
      pan.connect(dryBus);
      pan.connect(wetBus);
    } else {
      gain.connect(dryBus);
      gain.connect(wetBus);
    }
    src.start(now);
  }

  function playMissile() {
    if (!initialized || !ctx || ctx.state !== 'running' || muted) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = missileBuffer;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;

    const gain = ctx.createGain();
    gain.gain.value = 0.52;

    src.connect(gain);
    gain.connect(dryBus);
    gain.connect(wetBus);
    src.start(now);
  }

  function playExplosion(distance = 120, scale = 1.0) {
    if (!initialized || !ctx || ctx.state !== 'running' || muted) return;
    // Atraso realista da velocidade do som (limitado para manter boa resposta no jogo)
    const delay = clamp(distance / 480, 0, 0.85);
    const startAt = ctx.currentTime + delay;

    const src = ctx.createBufferSource();
    src.buffer = explosionBuffers[Math.floor(Math.random() * explosionBuffers.length)];
    src.playbackRate.value = (0.88 + Math.random() * 0.16) / Math.sqrt(clamp(scale, 0.7, 1.5));

    // Atenuação de distância e absorção atmosférica de agudos
    const atten = clamp(1 / (1 + distance / 420), 0.12, 1.0) * clamp(scale, 0.4, 1.35);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = clamp(5200 / (1 + distance / 260), 380, 5200);

    const gain = ctx.createGain();
    gain.gain.value = atten * 0.85;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dryBus);
    gain.connect(wetBus);
    src.start(startAt);
  }

  function toggleMute() {
    muted = !muted;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.78, ctx.currentTime, 0.04);
    }
    return muted;
  }

  return {
    init,
    update,
    playGun,
    playMissile,
    playExplosion,
    toggleMute,
    get muted() { return muted; }
  };
}
