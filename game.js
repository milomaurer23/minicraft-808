// ═══════════════════════════════════════════════════
//  MiniCraft v2.7 — The 808 Survival Master Update
// ═══════════════════════════════════════════════════

const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
const AudioEngine = {
    masterGain: null, musicGain: null, initialized: false, droneStarted: false, 
    drumBuffers: {}, loopBuffer: null, loopSource: null,
    sampleStatus: { drum_kick: '⏳', drum_snare: '⏳', drum_hihat: '⏳', drum_clap: '⏳' },
    isPlaying: false, bpm: 120, currentStep: 0, nextNoteTime: 0, scheduleAheadTime: 0.1, lookahead: 25, timerID: null,

    init() {
        if (this.initialized) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
        audioCtx.resume().then(() => {
            this.masterGain = audioCtx.createGain(); this.masterGain.connect(audioCtx.destination);
            this.musicGain = audioCtx.createGain(); this.musicGain.gain.value = 0.2; this.musicGain.connect(this.masterGain);
            // ── Synthetic plate reverb (impulse response) ──
            const revLen = audioCtx.sampleRate * 2.2;
            const revBuf = audioCtx.createBuffer(2, revLen, audioCtx.sampleRate);
            for (let c = 0; c < 2; c++) { const d = revBuf.getChannelData(c); for (let i = 0; i < revLen; i++) d[i] = (Math.random()*2-1) * Math.pow(1 - i/revLen, 2.5); }
            this.reverbNode = audioCtx.createConvolver(); this.reverbNode.buffer = revBuf;
            this.reverbGain = audioCtx.createGain(); this.reverbGain.gain.value = 1.0;
            this.reverbNode.connect(this.reverbGain); this.reverbGain.connect(this.masterGain);
            this.loadSamples(); this.loadHomeLoop(); this.initialized = true;
            console.log("AudioEngine: SYSTEM LIVE.");
        });
    },

    async loadSamples() {
        const samples = {
            drum_kick: 'TR808 sounds/TR808_One_Shots/TR808_Kicks/Bassdrum_D11_T1_H_1_-_TR808TDM_Zenhiser.wav',
            drum_snare: 'TR808 sounds/TR808_One_Shots/TR808_Snares/Snare_S3_T5_H_3_-_TR808TDM_Zenhiser.wav',
            drum_hihat: 'TR808 sounds/TR808_One_Shots/TR808_Hi_Hats/HiHat_Closed_H_2_-_TR808TDM_Zenhiser.wav',
            drum_clap: 'TR808 sounds/TR808_One_Shots/TR808_Claps/Clap_H_1_-_TR808TDM_Zenhiser.wav'
        };
        this.drumRawBuffers = {};
        for (const [type, url] of Object.entries(samples)) {
            try {
                const response = await fetch(encodeURI(url));
                const arrayBuffer = await response.arrayBuffer();
                this.drumRawBuffers[type] = arrayBuffer.slice(0); // keep a copy for offline export
                this.drumBuffers[type] = await audioCtx.decodeAudioData(arrayBuffer);
                this.sampleStatus[type] = '✅';
            } catch (e) { this.sampleStatus[type] = '❌'; }
        }
    },

    async loadHomeLoop() {
        try {
            const response = await fetch(encodeURI('TR808 sounds/TR808_Loops/OLIVER_128_drum_loop_808_electro_funk_pyramid_full.wav'));
            if (!response.ok) throw new Error();
            const arrayBuffer = await response.arrayBuffer();
            this.loopBuffer = await audioCtx.decodeAudioData(arrayBuffer);
            // buffer ready but NOT auto-playing — user builds their pattern first
        } catch (e) { console.warn("AudioEngine: Home loop missing — no background audio."); }
    },

    startHomeLoop() {
        if (this.loopSource) this.loopSource.stop();
        this.loopSource = audioCtx.createBufferSource();
        this.loopSource.buffer = this.loopBuffer; this.loopSource.loop = true;
        this.loopSource.connect(this.musicGain); this.loopSource.start();
    },

    toggleSequencer() {
        this.isPlaying = !this.isPlaying;
        if (this.isPlaying) { if (this.loopSource) this.loopSource.stop(); this.loopSource = null; this.currentStep = 0; this.nextNoteTime = audioCtx.currentTime; this.scheduler(); }
        else { clearTimeout(this.timerID); }
        const btn = document.getElementById('playBtn'); if (btn) btn.classList.toggle('playing', this.isPlaying);
    },

    scheduler() {
        while (this.nextNoteTime < audioCtx.currentTime + this.scheduleAheadTime) {
            this.scheduleNote(this.currentStep, this.nextNoteTime);
            this.nextNoteTime += (60.0 / this.bpm) / 4; 
            this.currentStep = (this.currentStep + 1) % 16;
        }
        this.timerID = setTimeout(() => this.scheduler(), this.lookahead);
    },

    scheduleNote(step, time) {
        let hit = false;
        const sx = SEQ_STAGE.x + step;
        for (const [inst, ry] of Object.entries(SEQ_STAGE.rows)) {
            const key = `${sx},${ry},${SEQ_STAGE.z}`;
            // Only drum_ blocks count as active slots — prevents stone/dirt from triggering
            if (game.drumBlocks.has(key)) {
                const snd = (game.rowSounds && game.rowSounds[ry]) || inst;
                this.playSample(snd, time, key);
                hit = true;
            }
        }
        if (hit) game.lastBeatTime = time;
        if (game.seqOpen) {
            setTimeout(() => {
                document.querySelectorAll('.seq-btn').forEach(b => b.classList.remove('playhead'));
                document.querySelectorAll(`.step-${step}`).forEach(b => b.classList.add('playhead'));
            }, Math.max(0, (time - audioCtx.currentTime) * 1000));
        }
    },

    playSample(type, time, key = null) {
        // Resolve per-row params from the sound's base instrument name (or any matching param key)
        const p = game.params[type] || Object.values(game.params)[0];
        const buffer = this.drumBuffers[type];
        if (buffer) {
            const src = audioCtx.createBufferSource(); src.buffer = buffer;
            const env = audioCtx.createGain();
            // Attack envelope
            const atk = (p && p.attack > 0) ? p.attack : 0;
            if (atk > 0) { env.gain.setValueAtTime(0.001, time); env.gain.linearRampToValueAtTime(1.0, time + atk); }
            else { env.gain.setValueAtTime(1.0, time); }
            src.connect(env); env.connect(this.masterGain);
            // Reverb send
            if (p && p.reverb > 0 && this.reverbNode) {
                const wet = audioCtx.createGain(); wet.gain.value = p.reverb;
                env.connect(wet); wet.connect(this.reverbNode);
            }
            // Delay send
            if (p && p.delay > 0) {
                const dly = audioCtx.createDelay(1.0); dly.delayTime.value = p.delay * 0.5;
                const dfb = audioCtx.createGain(); dfb.gain.value = 0.35;
                const dwet = audioCtx.createGain(); dwet.gain.value = p.delay * 0.6;
                env.connect(dwet); dwet.connect(dly); dly.connect(dfb); dfb.connect(dly);
                dly.connect(this.masterGain);
            }
            src.start(time);
        }
        else { this.drumSynth(type, time); }
        if (key) {
            const [bx, by, bz] = key.split(',').map(Number);
            setTimeout(() => {
                const m = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), new THREE.MeshBasicMaterial({ color: 0xFFFFFF, transparent: true, opacity: 0.4 }));
                m.position.set(bx, by, bz); game.scene.add(m); setTimeout(() => { game.scene.remove(m); }, 100);
            }, Math.max(0, (time - audioCtx.currentTime) * 1000));
        }
    },

    drumSynth(type, time) {
        const p = game.params[type] || { tuning: 1, decay: 0.2 };
        const mkNoise = (dur) => { const nb = audioCtx.createBufferSource(), b = audioCtx.createBuffer(1, audioCtx.sampleRate * dur, audioCtx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; nb.buffer = b; return nb; };
        if (type === 'drum_kick') {
            const g = audioCtx.createGain(); g.connect(this.masterGain);
            const osc = audioCtx.createOscillator(); osc.frequency.setValueAtTime(150 * p.tuning, time); osc.frequency.exponentialRampToValueAtTime(40, time + 0.12);
            g.gain.setValueAtTime(1.0, time); g.gain.exponentialRampToValueAtTime(0.001, time + p.decay);
            osc.connect(g); osc.start(time); osc.stop(time + p.decay + 0.1);
        } else if (type === 'drum_snare') {
            // Noise body through bandpass (snare rattle 700-900 Hz)
            const g = audioCtx.createGain(); g.connect(this.masterGain);
            const n = mkNoise(0.3); const f = audioCtx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 800 * p.tuning; f.Q.value = 0.7;
            g.gain.setValueAtTime(0.5, time); g.gain.exponentialRampToValueAtTime(0.001, time + p.decay);
            n.connect(f); f.connect(g); n.start(time);
            // Short low-freq crack for the attack transient
            const og = audioCtx.createGain(); og.connect(this.masterGain);
            const osc = audioCtx.createOscillator(); osc.frequency.setValueAtTime(180 * p.tuning, time); osc.frequency.exponentialRampToValueAtTime(60, time + 0.04);
            og.gain.setValueAtTime(0.55, time); og.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
            osc.connect(og); osc.start(time); osc.stop(time + 0.06);
        } else if (type === 'drum_hihat') {
            // Very short, very bright — clearly different from snare
            const g = audioCtx.createGain(); g.connect(this.masterGain);
            const n = mkNoise(0.08); const f = audioCtx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 9000 * p.tuning;
            g.gain.setValueAtTime(0.28, time); g.gain.exponentialRampToValueAtTime(0.001, time + 0.045);
            n.connect(f); f.connect(g); n.start(time);
        } else { // clap — burst of noise with brief reverb tail
            const g = audioCtx.createGain(); g.connect(this.masterGain);
            const n = mkNoise(0.15); const f = audioCtx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1400 * p.tuning; f.Q.value = 1.5;
            g.gain.setValueAtTime(0.6, time); g.gain.exponentialRampToValueAtTime(0.001, time + p.decay);
            n.connect(f); f.connect(g); n.start(time);
        }
    },

    testBeep() { this.init(); this.playSound(440, 'sine', 0.2, 0.4); },
    startAmbientMusic() {
        const playDrone = () => { if (!this.initialized) return; const osc = audioCtx.createOscillator(), g = audioCtx.createGain(), f = audioCtx.createBiquadFilter(); osc.type = 'sine'; osc.frequency.value = 110 * (Math.random() > 0.5 ? 1 : 1.5); f.type = 'lowpass'; f.frequency.value = 350; g.gain.setValueAtTime(0, audioCtx.currentTime); g.gain.linearRampToValueAtTime(0.12, audioCtx.currentTime + 10); g.gain.linearRampToValueAtTime(0, audioCtx.currentTime + 24); osc.connect(f); f.connect(g); g.connect(this.musicGain); osc.start(); osc.stop(audioCtx.currentTime + 25); setTimeout(playDrone, 16000); };
        playDrone();
    },

    playSound(freq, type, duration, volume = 0.1) { if (!this.initialized) return; if (audioCtx.state === 'suspended') audioCtx.resume(); const osc = audioCtx.createOscillator(), g = audioCtx.createGain(); osc.type = type; osc.frequency.setValueAtTime(freq, audioCtx.currentTime); g.gain.setValueAtTime(volume, audioCtx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + duration); osc.connect(g); g.connect(this.masterGain); osc.start(); osc.stop(audioCtx.currentTime + duration); },

    async loadBuffer(id, path) {
        try {
            const res = await fetch(encodeURI(path)); if (!res.ok) throw new Error('HTTP ' + res.status);
            const raw = await res.arrayBuffer();
            this.drumRawBuffers = this.drumRawBuffers || {};
            this.drumRawBuffers[id] = raw.slice(0);
            this.drumBuffers[id] = await audioCtx.decodeAudioData(raw);
            return true;
        } catch (e) { console.warn('loadBuffer failed:', id, e); return false; }
    },

    drumSynthOffline(ctx, dest, type, time, p) {
        const mkNoise = (dur) => { const nb = ctx.createBufferSource(), b = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; nb.buffer = b; return nb; };
        if (type === 'drum_kick') {
            const g = ctx.createGain(); g.connect(dest); const osc = ctx.createOscillator(); osc.frequency.setValueAtTime(150 * p.tuning, time); osc.frequency.exponentialRampToValueAtTime(40, time + 0.12); g.gain.setValueAtTime(1.0, time); g.gain.exponentialRampToValueAtTime(0.001, time + p.decay); osc.connect(g); osc.start(time); osc.stop(time + p.decay + 0.1);
        } else if (type === 'drum_snare') {
            const g = ctx.createGain(); g.connect(dest); const n = mkNoise(0.3); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 800 * p.tuning; f.Q.value = 0.7; g.gain.setValueAtTime(0.5, time); g.gain.exponentialRampToValueAtTime(0.001, time + p.decay); n.connect(f); f.connect(g); n.start(time);
            const og = ctx.createGain(); og.connect(dest); const osc = ctx.createOscillator(); osc.frequency.setValueAtTime(180 * p.tuning, time); osc.frequency.exponentialRampToValueAtTime(60, time + 0.04); og.gain.setValueAtTime(0.55, time); og.gain.exponentialRampToValueAtTime(0.001, time + 0.05); osc.connect(og); osc.start(time); osc.stop(time + 0.06);
        } else if (type === 'drum_hihat') {
            const g = ctx.createGain(); g.connect(dest); const n = mkNoise(0.08); const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 9000 * p.tuning; g.gain.setValueAtTime(0.28, time); g.gain.exponentialRampToValueAtTime(0.001, time + 0.045); n.connect(f); f.connect(g); n.start(time);
        } else {
            const g = ctx.createGain(); g.connect(dest); const n = mkNoise(0.15); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1400 * p.tuning; f.Q.value = 1.5; g.gain.setValueAtTime(0.6, time); g.gain.exponentialRampToValueAtTime(0.001, time + p.decay); n.connect(f); f.connect(g); n.start(time);
        }
    },

    async exportLoop() {
        if (!this.initialized) { alert('Click the screen first to initialize audio, then try again.'); return; }
        const btn = document.getElementById('exportLoopBtn');
        if (btn) { btn.textContent = 'RENDERING...'; btn.disabled = true; }
        try {
            const EXPORT_BARS = 8;  // 8 bars = 8 repeats of the 16-step pattern
            const stepDur = 60 / (this.bpm * 4); // duration of one 16th-note step
            const barDur = stepDur * 16;           // duration of one full bar/loop
            const totalSteps = EXPORT_BARS * 16;
            // Exact length — no extra tail so it loops perfectly in a DAW
            const loopDur = totalSteps * stepDur;
            const sr = audioCtx.sampleRate;
            const offCtx = new OfflineAudioContext(2, Math.ceil(sr * loopDur), sr);
            // Decode all raw sample buffers into the offline context
            const offBufs = {};
            for (const [id, raw] of Object.entries(this.drumRawBuffers || {})) {
                try { offBufs[id] = await offCtx.decodeAudioData(raw.slice(0)); } catch (_) {}
            }
            // Schedule 8 bars worth of steps
            for (let bar = 0; bar < EXPORT_BARS; bar++) {
                for (let step = 0; step < 16; step++) {
                    const t = (bar * 16 + step) * stepDur;
                    const sx = SEQ_STAGE.x + step;
                    for (const [inst, ry] of Object.entries(SEQ_STAGE.rows)) {
                        const key = `${sx},${ry},${SEQ_STAGE.z}`;
                        if (!game.drumBlocks.has(key)) continue;
                        // Honour per-row sound assignment
                        const sndId = (game.rowSounds && game.rowSounds[ry]) || inst;
                        const p = game.params[inst] || { tuning: 1, decay: 0.2 };
                        const buf = offBufs[sndId] || offBufs[inst];
                        if (buf) {
                            const src = offCtx.createBufferSource(); src.buffer = buf;
                            src.connect(offCtx.destination); src.start(t);
                        } else {
                            this.drumSynthOffline(offCtx, offCtx.destination, inst, t, p);
                        }
                    }
                }
            }
            const rendered = await offCtx.startRendering();
            const wav = audioBufferToWav(rendered);
            const url = URL.createObjectURL(wav);
            const a = document.createElement('a');
            a.href = url;
            a.download = `808beat_${this.bpm}bpm_8bars.wav`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
        } finally {
            if (btn) { btn.textContent = '⬇ EXPORT LOOP'; btn.disabled = false; }
        }
    }
};

// ── Full TR-808 sample catalog ────────────────────────────────────────────────
const P = 'TR808 sounds/TR808_One_Shots/';
const SAMPLE_CATALOG = [
    { cat:'KICK',    name:'Kick D11 T1',   id:'drum_kick',   path: P+'TR808_Kicks/Bassdrum_D11_T1_H_1_-_TR808TDM_Zenhiser.wav' },
    { cat:'KICK',    name:'Kick D11 T7',   id:'kick_d11t7',  path: P+'TR808_Kicks/Bassdrum_D11_T7_S_3_-_TR808TDM_Zenhiser.wav' },
    { cat:'KICK',    name:'Kick D3 T5',    id:'kick_d3t5',   path: P+'TR808_Kicks/Bassdrum_D3_T5_S_2_-_TR808TDM_Zenhiser.wav' },
    { cat:'KICK',    name:'Kick D5 T9',    id:'kick_d5t9',   path: P+'TR808_Kicks/Bassdrum_D5_T9_H_2_-_TR808TDM_Zenhiser.wav' },
    { cat:'KICK',    name:'Kick D9 T5',    id:'kick_d9t5',   path: P+'TR808_Kicks/Bassdrum_D9_T5_H_4_-_TR808TDM_Zenhiser.wav' },
    { cat:'KICK',    name:'Nokia Kick',    id:'kick_nokia',  path: P+'TR808_Kicks/OS_DTD_kick_nokia.wav' },
    { cat:'SNARE',   name:'Snare S3 T5',   id:'drum_snare',  path: P+'TR808_Snares/Snare_S3_T5_H_3_-_TR808TDM_Zenhiser.wav' },
    { cat:'SNARE',   name:'Snare S5 T9',   id:'snare_s5t9',  path: P+'TR808_Snares/Snare_S5_T9_H_1_-_TR808TDM_Zenhiser.wav' },
    { cat:'SNARE',   name:'Snare S9 T5',   id:'snare_s9t5',  path: P+'TR808_Snares/Snare_S9_T5_S_1_-_TR808TDM_Zenhiser.wav' },
    { cat:'SNARE',   name:'Snare S11 T1',  id:'snare_s11t1', path: P+'TR808_Snares/Snare_S11_T1_S_2_-_TR808TDM_Zenhiser.wav' },
    { cat:'SNARE',   name:'Snare S9 T11',  id:'snare_s9t11', path: P+'TR808_Snares/Snare_S9_T11_H_3_-_TR808TDM_Zenhiser.wav' },
    { cat:'HI-HAT',  name:'Closed H2',     id:'drum_hihat',  path: P+'TR808_Hi_Hats/HiHat_Closed_H_2_-_TR808TDM_Zenhiser.wav' },
    { cat:'HI-HAT',  name:'Closed H6',     id:'hh_cl_h6',    path: P+'TR808_Hi_Hats/HiHat_Closed_H_6_-_TR808TDM_Zenhiser.wav' },
    { cat:'HI-HAT',  name:'Open D5',       id:'hh_op_d5',    path: P+'TR808_Hi_Hats/HiHat_Open_D5_H_1_-_TR808TDM_Zenhiser.wav' },
    { cat:'HI-HAT',  name:'Open D7',       id:'hh_op_d7',    path: P+'TR808_Hi_Hats/HiHat_Open_D7_H_2_-_TR808TDM_Zenhiser.wav' },
    { cat:'HI-HAT',  name:'Open D11',      id:'hh_op_d11',   path: P+'TR808_Hi_Hats/HiHat_Open_D11_S_1_-_TR808TDM_Zenhiser.wav' },
    { cat:'CLAP',    name:'Clap H1',       id:'drum_clap',   path: P+'TR808_Claps/Clap_H_1_-_TR808TDM_Zenhiser.wav' },
    { cat:'CLAP',    name:'Clap H8',       id:'clap_h8',     path: P+'TR808_Claps/Clap_H_8_-_TR808TDM_Zenhiser.wav' },
    { cat:'CLAP',    name:'Clap S6',       id:'clap_s6',     path: P+'TR808_Claps/Clap_S_6_-_TR808TDM_Zenhiser.wav' },
    { cat:'COWBELL', name:'Cowbell H5',    id:'cow_h5',      path: P+'TR808_Percussion/Cow_Bell_H_5_-_TR808TDM_Zenhiser.wav' },
    { cat:'COWBELL', name:'Cowbell H7',    id:'cow_h7',      path: P+'TR808_Percussion/Cow_Bell_H_7_-_TR808TDM_Zenhiser.wav' },
    { cat:'COWBELL', name:'Cowbell H8',    id:'cow_h8',      path: P+'TR808_Percussion/Cow_Bell_H_8_-_TR808TDM_Zenhiser.wav' },
    { cat:'COWBELL', name:'Cowbell S6',    id:'cow_s6',      path: P+'TR808_Percussion/Cow_Bell_S_6_-_TR808TDM_Zenhiser.wav' },
    { cat:'CONGA',   name:'Conga Hi T7',   id:'conga_hi',    path: P+'TR808_Percussion/Conga_High_T7_H_1_-_TR808TDM_Zenhiser.wav' },
    { cat:'CONGA',   name:'Conga Hi T9',   id:'conga_hi2',   path: P+'TR808_Percussion/Conga_High_T9_H_2_-_TR808TDM_Zenhiser.wav' },
    { cat:'CONGA',   name:'Conga Mid T3',  id:'conga_mid',   path: P+'TR808_Percussion/Conga_Medium_T3_S_2_-_TR808TDM_Zenhiser.wav' },
    { cat:'CONGA',   name:'Conga Low T11', id:'conga_lo',    path: P+'TR808_Percussion/Conga_Low_T11_S_2_-_TR808TDM_Zenhiser.wav' },
    { cat:'RIMSHOT', name:'Rimshot H5',    id:'rim_h5',      path: P+'TR808_Percussion/Rimshot_H_5_-_TR808TDM_Zenhiser.wav' },
    { cat:'RIMSHOT', name:'Rimshot S4',    id:'rim_s4',      path: P+'TR808_Percussion/Rimshot_S_4_-_TR808TDM_Zenhiser.wav' },
    { cat:'CLAVE',   name:'Clave H2',      id:'clave_h2',    path: P+'TR808_Percussion/Clave_H_2_-_TR808TDM_Zenhiser.wav' },
    { cat:'CLAVE',   name:'Clave H7',      id:'clave_h7',    path: P+'TR808_Percussion/Clave_H_7_-_TR808TDM_Zenhiser.wav' },
    { cat:'MARACA',  name:'Maraca H2',     id:'mar_h2',      path: P+'TR808_Percussion/Maraca_H_2_-_TR808TDM_Zenhiser.wav' },
    { cat:'MARACA',  name:'Maraca S4',     id:'mar_s4',      path: P+'TR808_Percussion/Maraca_S_4_-_TR808TDM_Zenhiser.wav' },
    { cat:'TOM',     name:'Tom Hi T1',     id:'tom_hi',      path: P+'TR808_Toms/Tom_High_T1_H_3_-_TR808TDM_Zenhiser.wav' },
    { cat:'TOM',     name:'Tom Mid T3',    id:'tom_mid',     path: P+'TR808_Toms/Tom_Medium_T3_S_1_-_TR808TDM_Zenhiser.wav' },
    { cat:'TOM',     name:'Tom Low T1',    id:'tom_lo',      path: P+'TR808_Toms/Tom_Low_T1_H_1_-_TR808TDM_Zenhiser.wav' },
];

// ── Sound Picker ──────────────────────────────────────────────────────────────
// ── Roland-style drum label signs on the sequencer wall ─────────────────────
function drawDrumIcon(canvas, instType, soundName) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    // Roland dark panel background
    ctx.fillStyle = '#111108'; ctx.fillRect(0, 0, W, H);
    // Orange border
    ctx.strokeStyle = '#ff6600'; ctx.lineWidth = 4;
    ctx.strokeRect(3, 3, W - 6, H - 6);
    // Inner accent line
    ctx.strokeStyle = '#ff880044'; ctx.lineWidth = 2;
    ctx.strokeRect(7, 7, W - 14, H - 14);

    ctx.strokeStyle = '#ff8800'; ctx.fillStyle = '#ff8800'; ctx.lineCap = 'round';

    const cx = W / 2, cy = H * 0.36;
    if (instType === 'drum_kick') {
        // Bass drum: large circle with resonance lines + beater
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(cx, cy, W * 0.28, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(cx, cy, W * 0.18, 0, Math.PI * 2); ctx.stroke();
        // Beater arm
        ctx.lineWidth = 4; ctx.beginPath();
        ctx.moveTo(cx - W*0.08, cy + H*0.08); ctx.lineTo(cx + W*0.18, cy - H*0.02);
        ctx.stroke();
        ctx.beginPath(); ctx.arc(cx - W*0.1, cy + H*0.1, 5, 0, Math.PI*2); ctx.fill();
    } else if (instType === 'drum_snare') {
        // Snare drum: cylinder top-view with tension rods
        ctx.lineWidth = 3;
        ctx.strokeRect(cx - W*0.28, cy - H*0.15, W*0.56, H*0.3);
        // Snare wires (4 horizontal lines)
        ctx.lineWidth = 1.5; ctx.strokeStyle = '#ffaa44';
        for (let i = 0; i < 4; i++) {
            const ly = cy - H*0.04 + i * H*0.04;
            ctx.beginPath(); ctx.moveTo(cx - W*0.24, ly); ctx.lineTo(cx + W*0.24, ly); ctx.stroke();
        }
        // Tension rod dots on sides
        ctx.fillStyle = '#ff8800';
        for (let i = 0; i < 4; i++) {
            const ly = cy - H*0.12 + i * H*0.08;
            ctx.beginPath(); ctx.arc(cx - W*0.28, ly, 3, 0, Math.PI*2); ctx.fill();
            ctx.beginPath(); ctx.arc(cx + W*0.28, ly, 3, 0, Math.PI*2); ctx.fill();
        }
    } else if (instType === 'drum_hihat') {
        // Hi-hat: two oval cymbals on a stand
        ctx.lineWidth = 3; ctx.strokeStyle = '#ff8800';
        ctx.beginPath(); ctx.ellipse(cx, cy - H*0.08, W*0.3, H*0.07, 0, 0, Math.PI*2); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(cx, cy + H*0.05, W*0.3, H*0.07, 0, 0, Math.PI*2); ctx.stroke();
        // Centre knob
        ctx.fillStyle = '#ff6600';
        ctx.beginPath(); ctx.arc(cx, cy - H*0.08, 4, 0, Math.PI*2); ctx.fill();
        // Stand rod
        ctx.lineWidth = 3; ctx.beginPath();
        ctx.moveTo(cx, cy + H*0.12); ctx.lineTo(cx, cy + H*0.22); ctx.stroke();
    } else {
        // Clap (CP): two stylised hand silhouettes
        ctx.lineWidth = 3; ctx.strokeStyle = '#ff8800';
        // Left hand (simple fan shape)
        ctx.beginPath(); ctx.arc(cx - W*0.12, cy, W*0.16, -Math.PI*0.9, -Math.PI*0.1); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx - W*0.12, cy); ctx.lineTo(cx - W*0.28, cy - H*0.04); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx - W*0.12, cy); ctx.lineTo(cx - W*0.26, cy - H*0.11); ctx.stroke();
        // Right hand (mirror)
        ctx.beginPath(); ctx.arc(cx + W*0.12, cy, W*0.16, -Math.PI*0.9, -Math.PI*0.1, true); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx + W*0.12, cy); ctx.lineTo(cx + W*0.28, cy - H*0.04); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx + W*0.12, cy); ctx.lineTo(cx + W*0.26, cy - H*0.11); ctx.stroke();
        // Impact lines between hands
        ctx.strokeStyle = '#ffcc44'; ctx.lineWidth = 1.5;
        for (let i = -2; i <= 2; i++) {
            ctx.beginPath(); ctx.moveTo(cx + i*W*0.05, cy - H*0.14); ctx.lineTo(cx + i*W*0.07, cy - H*0.22); ctx.stroke();
        }
    }
    // Bold abbreviated label (BD / SD / HH / CP)
    const abbr = { drum_kick:'BD', drum_snare:'SD', drum_hihat:'HH', drum_clap:'CP' }[instType] || '??';
    ctx.fillStyle = '#ff6600';
    ctx.font = `bold ${Math.round(H * 0.18)}px monospace`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(abbr, W / 2, H * 0.76);
    // Smaller sound name
    ctx.fillStyle = '#ffaa66';
    ctx.font = `${Math.round(H * 0.1)}px monospace`;
    const shortName = (soundName || '').substring(0, 12);
    ctx.fillText(shortName, W / 2, H * 0.91);
}

function refreshSeqLabels() {
    // Remove old label sign meshes
    (game.seqLabelMeshes || []).forEach(m => {
        if (m.material && m.material.map) m.material.map.dispose();
        game.scene.remove(m);
    });
    game.seqLabelMeshes = [];
    if (!game.scene) return;
    const { x: sx, z: sz, rows } = SEQ_STAGE;
    for (const [inst, ry] of Object.entries(rows)) {
        const soundId = (game.rowSounds && game.rowSounds[ry]) || inst;
        const soundMeta = SAMPLE_CATALOG.find(s => s.id === soundId);
        const soundName = soundMeta ? soundMeta.name : inst.replace('drum_', '').toUpperCase();
        const canvas = document.createElement('canvas');
        canvas.width = 128; canvas.height = 128;
        drawDrumIcon(canvas, inst, soundName);
        const tex = new THREE.CanvasTexture(canvas);
        const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.FrontSide });
        // Plane sits flush on the +Z face of the label block, facing the player (who is at Z > sz)
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.92), mat);
        plane.position.set(sx - 2, ry, sz + 0.52);
        game.scene.add(plane);
        game.seqLabelMeshes.push(plane);
    }
}

let pickerTargetRow = null;

function openSoundPicker(rowY) {
    pickerTargetRow = rowY;
    document.exitPointerLock();
    const el = document.getElementById('soundPickerOverlay');
    el.style.display = 'flex';
    buildSoundPickerUI();
}
function closeSoundPicker() {
    document.getElementById('soundPickerOverlay').style.display = 'none';
    if (!game.invOpen && !game.seqOpen && !game.menuOpen) document.getElementById('gameCanvas').requestPointerLock();
}
function buildSoundPickerUI() {
    const grid = document.getElementById('soundPickerGrid');
    grid.innerHTML = '';
    const currentId = game.rowSounds[pickerTargetRow];
    let lastCat = null;
    for (const s of SAMPLE_CATALOG) {
        if (s.cat !== lastCat) {
            lastCat = s.cat;
            const h = document.createElement('div'); h.className = 'picker-cat'; h.textContent = s.cat; grid.appendChild(h);
        }
        const btn = document.createElement('button');
        btn.className = 'picker-sample' + (s.id === currentId ? ' picker-selected' : '');
        btn.textContent = s.name;
        btn.onclick = async () => {
            AudioEngine.init();
            if (!AudioEngine.drumBuffers[s.id] && s.path) {
                btn.textContent = '⏳ ' + s.name;
                await AudioEngine.loadBuffer(s.id, s.path);
                btn.textContent = s.name;
            }
            game.rowSounds[pickerTargetRow] = s.id;
            AudioEngine.playSample(s.id, audioCtx.currentTime);
            refreshSeqLabels();
            if (game.seqOpen) buildSequencerUI();
            closeSoundPicker();
        };
        grid.appendChild(btn);
    }
    // Drag-and-drop a .wav from Finder
    const drop = document.getElementById('soundPickerDrop');
    if (drop) {
        drop.ondragover = e => { e.preventDefault(); drop.style.borderColor = '#ff6600'; };
        drop.ondragleave = () => { drop.style.borderColor = '#444'; };
        drop.ondrop = async e => {
            e.preventDefault(); drop.style.borderColor = '#444';
            const file = e.dataTransfer.files[0];
            if (!file) return;
            const id = 'custom_' + file.name.replace(/\W/g, '_');
            AudioEngine.init();
            const raw = await file.arrayBuffer();
            try {
                AudioEngine.drumRawBuffers = AudioEngine.drumRawBuffers || {};
                AudioEngine.drumRawBuffers[id] = raw.slice(0);
                AudioEngine.drumBuffers[id] = await audioCtx.decodeAudioData(raw);
                SAMPLE_CATALOG.push({ cat: 'CUSTOM', name: file.name.replace(/\.wav$/i,'').slice(0,18), id, path: null });
                game.rowSounds[pickerTargetRow] = id;
                AudioEngine.playSample(id, audioCtx.currentTime);
                refreshSeqLabels();
                if (game.seqOpen) buildSequencerUI();
                closeSoundPicker();
            } catch(err) { drop.textContent = '❌ decode failed'; }
        };
    }
}

function audioBufferToWav(buffer) {
    const numCh = buffer.numberOfChannels, sr = buffer.sampleRate, len = buffer.length;
    const ab = new ArrayBuffer(44 + len * numCh * 2), v = new DataView(ab);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    ws(0,'RIFF'); v.setUint32(4, 36 + len*numCh*2, true); ws(8,'WAVE'); ws(12,'fmt ');
    v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,numCh,true);
    v.setUint32(24,sr,true); v.setUint32(28,sr*numCh*2,true); v.setUint16(32,numCh*2,true);
    v.setUint16(34,16,true); ws(36,'data'); v.setUint32(40,len*numCh*2,true);
    let off = 44;
    for (let i = 0; i < len; i++) for (let c = 0; c < numCh; c++) {
        v.setInt16(off, Math.max(-1,Math.min(1,buffer.getChannelData(c)[i])) * 0x7FFF, true); off += 2;
    }
    return new Blob([ab], { type: 'audio/wav' });
}

const WORLD_SIZE = 80, WATER_LEVEL = 7, REACH = 9, JUMP_FORCE = 0.28, MOVE_SPEED = 0.15;

// Physical in-world sequencer stage.
// 16 step slots (X axis) × 4 instrument rows (Y axis) at a fixed Z wall.
// Placing any block in a slot activates that step; the row determines the sound.
const SEQ_STAGE = { x: 32, z: 10, rows: { drum_kick: 14, drum_snare: 15, drum_hihat: 16, drum_clap: 17 } };
function seqSlotKey(step, inst) { return `${SEQ_STAGE.x + step},${SEQ_STAGE.rows[inst]},${SEQ_STAGE.z}`; }
function isSeqSlot(x, y, z) {
    if (z !== SEQ_STAGE.z) return null;
    const s = x - SEQ_STAGE.x; if (s < 0 || s > 15) return null;
    for (const [inst, ry] of Object.entries(SEQ_STAGE.rows)) { if (y === ry) return { step: s, inst }; }
    return null;
}
const BOX_GEO = new THREE.BoxGeometry(1, 1, 1);
const MATS = {};

const game = {
    scene: null, camera: null, renderer: null,
    player: { pos: new THREE.Vector3(40, 20, 28), vel: new THREE.Vector3(0, 0, 0), rotX: 0, rotY: 0, onGround: false },
    world: {}, drumBlocks: new Set(), animals: [], arrows: [], keys: {}, mouseLocked: false, raycaster: new THREE.Raycaster(),
    slot: 0, invOpen: false, seqOpen: false, menuOpen: false, currentPattern: 'A', miningTarget: null, miningProgress: 0,
    params: {
        drum_kick:  { tuning: 1, attack: 0,    decay: 0.5,  reverb: 0.0, delay: 0.0 },
        drum_snare: { tuning: 1, attack: 0,    decay: 0.2,  reverb: 0.1, delay: 0.0 },
        drum_hihat: { tuning: 1, attack: 0,    decay: 0.05, reverb: 0.0, delay: 0.0 },
        drum_clap:  { tuning: 1, attack: 0,    decay: 0.25, reverb: 0.2, delay: 0.0 }
    },
    ghostMesh: null, handGroup: null, handItem: null, swingTimer: 0, swordCooldown: 0, bowCharge: 0,
    lastTime: performance.now(), fpsFrames: 0, fpsAccum: 0, kills: 0, lastBeatTime: 0,
    beatPlane: null, guideMarkers: [], guideVisible: false, seqLabelMeshes: [],
    // Maps each sequencer row's Y position to a sound ID in AudioEngine.drumBuffers
    rowSounds: { 14: 'drum_kick', 15: 'drum_snare', 16: 'drum_hihat', 17: 'drum_clap' }
};

let seqData = {
    A: { drum_kick: new Array(16).fill(false), drum_snare: new Array(16).fill(false), drum_hihat: new Array(16).fill(false), drum_clap: new Array(16).fill(false) },
    B: { drum_kick: new Array(16).fill(false), drum_snare: new Array(16).fill(false), drum_hihat: new Array(16).fill(false), drum_clap: new Array(16).fill(false) }
};

const BLOCKS = {
    grass: { color: 0x5D8A2A, hardness: 0.6 }, dirt: { color: 0x8B5E3C, hardness: 0.5 }, stone: { color: 0x888888, hardness: 1.5, tool: 'pickaxe' }, wood: { color: 0x6B4F1D, hardness: 1.0 }, leaves: { color: 0x2A8B2A, transparent: true, opacity: 0.85, hardness: 0.2 }, sand: { color: 0xE8D5A0, hardness: 0.4 }, water: { color: 0x1E6FFF, transparent: true, opacity: 0.5, hardness: Infinity }, bedrock: { color: 0x333333, hardness: Infinity }, coal: { color: 0x222222, hardness: 1.5, tool: 'pickaxe' }, iron: { color: 0xCCCCCC, hardness: 2.0, tool: 'pickaxe' }, diamond: { color: 0x00FFFF, hardness: 3.0, tool: 'pickaxe' }, drum_kick: { color: 0xFF0000, hardness: 0.5 }, drum_snare: { color: 0xFFFF00, hardness: 0.5 }, drum_hihat: { color: 0x00FFFF, hardness: 0.5 }, drum_clap: { color: 0xFF00FF, hardness: 0.5 },
};

let HOTBAR = [
    { type: 'pickaxe', emoji: '⛏️', label: 'PICKAXE' },
    { type: 'sword', emoji: '🗡️', label: 'SWORD' },
    { type: 'bow', emoji: '🏹', label: 'BOW' },
    { type: 'grass', emoji: '🟩', label: 'GRASS' },
    { type: 'dirt', emoji: '🟫', label: 'DIRT' },
    { type: 'stone', emoji: '🪨', label: 'STONE' },
    { type: 'wood', emoji: '🪵', label: 'WOOD' },
    { type: 'drum_kick', emoji: '🥁', label: 'BASS DRUM' },
    { type: 'drum_snare', emoji: '🔔', label: 'SNARE' },
    { type: 'drum_clap', emoji: '👏', label: 'HAND CLAP' },
];

function buildMaterials() { for (const [type, props] of Object.entries(BLOCKS)) { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16; const ctx = canvas.getContext('2d'), r = (props.color >> 16) & 255, g = (props.color >> 8) & 255, b = props.color & 255; for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) { const n = (Math.random() - 0.5) * 40; ctx.fillStyle = `rgb(${Math.min(255, Math.max(0, r + n))}, ${Math.min(255, Math.max(0, g + n))}, ${Math.min(255, Math.max(0, b + n))})`; ctx.fillRect(x, y, 1, 1); } const tex = new THREE.CanvasTexture(canvas); tex.magFilter = tex.minFilter = THREE.NearestFilter; MATS[type] = new THREE.MeshLambertMaterial({ map: tex, transparent: !!props.transparent, opacity: props.opacity || 1.0 }); } }
function generateWorld() {
    game.world = {}; game.drumBlocks = new Set();
    for (let x = 0; x < WORLD_SIZE; x++) for (let z = 0; z < WORLD_SIZE; z++) {
        const h = Math.floor(Math.max(3, Math.min(20, 11 + Math.sin(x*0.07)*3 + Math.cos(z*0.07)*3)));
        game.world[`${x},0,${z}`] = 'bedrock';
        for (let y = 1; y <= h; y++) {
            let t = 'stone';
            if (y === h) t = (h <= WATER_LEVEL) ? 'sand' : 'grass';
            else if (y > h - 3) t = 'dirt';
            else if (y < h - 5 && Math.random() < 0.008) t = 'coal'; // rare coal, deep only
            game.world[`${x},${y},${z}`] = t;
        }
        if (h < WATER_LEVEL) for (let y = h + 1; y <= WATER_LEVEL; y++) game.world[`${x},${y},${z}`] = 'water';
    }
    generateSeqStage();
}

function generateSeqStage() {
    const { x: sx, z: sz, rows } = SEQ_STAGE;
    const rowYs = Object.values(rows); // [14,15,16,17]
    // ── Flatten a generous zone: wall at Z=sz, player platform at Z=sz+1..sz+18 ──
    for (let x = sx - 4; x <= sx + 19; x++) {
        for (let dz = 0; dz <= 18; dz++) {
            for (let y = 0; y <= 25; y++) delete game.world[`${x},${y},${sz + dz}`];
            game.world[`${x},0,${sz + dz}`] = 'bedrock';
            for (let y = 1; y <= 11; y++) game.world[`${x},${y},${sz + dz}`] = 'stone';
            // Grass surface on the approach platform (not the wall face itself)
            if (dz > 0) game.world[`${x},12,${sz + dz}`] = 'grass';
        }
    }
    // ── Wood frame around the slot grid ──
    // Bottom bar sits on the ground (Y=12), rows float above at Y=14-17
    for (let x = sx - 1; x <= sx + 16; x++) {
        game.world[`${x},12,${sz}`] = 'wood'; // bottom bar (ground level)
        game.world[`${x},13,${sz}`] = 'wood'; // sub-frame bar
        game.world[`${x},18,${sz}`] = 'wood'; // top bar
    }
    for (let y = 12; y <= 18; y++) {
        game.world[`${sx - 1},${y},${sz}`] = 'wood'; // left border
        game.world[`${sx + 16},${y},${sz}`] = 'wood'; // right border
    }
    // ── Beat-group dividers (thin wood columns between groups of 4) ──
    for (const gx of [sx + 3, sx + 7, sx + 11]) {
        for (let y = 14; y <= 17; y++) game.world[`${gx},${y},${sz}`] = 'wood';
    }
    // ── Coloured step-number markers above the top bar (diamond=beats 1/5/9/13, iron=rest) ──
    for (let s = 0; s < 16; s++) {
        game.world[`${sx + s},19,${sz}`] = s % 4 === 0 ? 'diamond' : 'iron';
    }
    // ── Instrument label blocks left of the wall (one per row, coloured) ──
    for (const [inst, ry] of Object.entries(rows)) {
        game.world[`${sx - 2},${ry},${sz}`] = inst;
    }
    // ── 64 slot positions start empty ──
    for (let s = 0; s < 16; s++) for (const ry of rowYs) delete game.world[`${sx + s},${ry},${sz}`];
    // ── Roland-style label signs on the label blocks ──
    if (game.scene) refreshSeqLabels();
}

function newWorld() {
    localStorage.removeItem('mc808_save');
    game.world = {}; game.drumBlocks = new Set();
    // Remove old label signs from scene before rebuild
    (game.seqLabelMeshes || []).forEach(m => { if (m.material && m.material.map) m.material.map.dispose(); game.scene.remove(m); });
    game.seqLabelMeshes = [];
    // Remove old animals
    (game.animals || []).forEach(a => game.scene.remove(a.mesh)); game.animals = [];
    game.player.pos.set(40, 20, 28); game.player.rotX = 0; game.player.rotY = 0;
    generateWorld(); spawnAnimals(); buildHotbarUI(); updateHandItem(); WorldRenderer.dirty = true;
    closeMenu(); document.getElementById('gameCanvas').requestPointerLock();
    flashMenuStatus('NEW WORLD GENERATED ✓');
}

const WorldRenderer = {
    instances: {}, maxInstances: 50000, dirty: false, crackMesh: null,
    init() { for (const type of Object.keys(BLOCKS)) { const im = new THREE.InstancedMesh(BOX_GEO, MATS[type], this.maxInstances); im.count = 0; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); game.scene.add(im); this.instances[type] = im; } this.crackMesh = new THREE.Mesh(new THREE.BoxGeometry(1.02, 1.02, 1.02), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.5, wireframe: true })); this.crackMesh.visible = false; game.scene.add(this.crackMesh); },
    update() { if (!this.dirty) return; const counts = {}; for (const type of Object.keys(BLOCKS)) counts[type] = 0; const dummy = new THREE.Object3D(); for (const [key, type] of Object.entries(game.world)) { if (!this.instances[type]) continue; const [x, y, z] = key.split(',').map(Number); dummy.position.set(x, y, z); dummy.updateMatrix(); this.instances[type].setMatrixAt(counts[type], dummy.matrix); counts[type]++; } for (const type of Object.keys(BLOCKS)) { this.instances[type].count = counts[type]; this.instances[type].instanceMatrix.needsUpdate = true; } this.dirty = false; },
    updateCracks(p, h) { if (p > 0 && game.miningTarget) { this.crackMesh.position.set(game.miningTarget.x, game.miningTarget.y, game.miningTarget.z); this.crackMesh.scale.setScalar(1 + (p/h)*0.08); this.crackMesh.visible = true; } else this.crackMesh.visible = false; }
};

function placeBlock(x, y, z, type) { if (!MATS[type]) return; game.world[`${x},${y},${z}`] = type; if (type.startsWith('drum_')) { game.drumBlocks.add(`${x},${y},${z}`); if (AudioEngine.initialized) AudioEngine.playSample(type, audioCtx.currentTime); } else { AudioEngine.playSound(260, 'sine', 0.12, 0.05); } WorldRenderer.dirty = true; }
function removeBlock(x, y, z) { const key = `${x},${y},${z}`, type = game.world[key]; if (!type || type === 'bedrock') return; AudioEngine.playSound(200, 'square', 0.12, 0.05); delete game.world[key]; game.drumBlocks.delete(key); WorldRenderer.dirty = true; }

function makeMat(hex) { return new THREE.MeshLambertMaterial({ color: hex }); }
function buildAnimalMesh(type) {
    const g = new THREE.Group();
    if (type === 'pig') {
        // Body - wide pink rectangle
        const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.75, 0.65), makeMat(0xF4A0A0));
        body.position.set(0, 0, 0); g.add(body);
        // Head - slightly darker, pushed forward
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.6, 0.6), makeMat(0xEA9595));
        head.position.set(0.7, 0.08, 0); g.add(head);
        // Snout
        const snout = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, 0.22), makeMat(0xFFB8B8));
        snout.position.set(1.02, 0.0, 0); g.add(snout);
        // 4 legs
        for (const [lx, lz] of [[-0.3,-0.2],[-0.3,0.2],[0.3,-0.2],[0.3,0.2]]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.45, 0.25), makeMat(0xE08888));
            leg.position.set(lx, -0.6, lz); g.add(leg);
        }
        // Tiny ears
        const earL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.08), makeMat(0xE08888));
        earL.position.set(0.6, 0.42, -0.22); g.add(earL);
        const earR = earL.clone(); earR.position.z = 0.22; g.add(earR);
    } else if (type === 'cow') {
        // Body - wide brown with white spots
        const body = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.85, 0.72), makeMat(0x6B4226));
        g.add(body);
        // White belly spot
        const belly = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 0.74), makeMat(0xEEEEDD));
        belly.position.set(0.1, -0.1, 0); g.add(belly);
        // Head
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.65, 0.65), makeMat(0x5C3A1E));
        head.position.set(0.75, 0.05, 0); g.add(head);
        // Muzzle
        const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.26, 0.55), makeMat(0xCCA882));
        muzzle.position.set(1.05, -0.06, 0); g.add(muzzle);
        // Horns
        for (const hz of [-0.22, 0.22]) {
            const horn = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.1), makeMat(0xDDCCAA));
            horn.position.set(0.66, 0.48, hz); g.add(horn);
        }
        // 4 thick legs
        for (const [lx, lz] of [[-0.32,-0.24],[-0.32,0.24],[0.32,-0.24],[0.32,0.24]]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.52, 0.28), makeMat(0x4A2A10));
            leg.position.set(lx, -0.68, lz); g.add(leg);
        }
        // Pink udder
        const udder = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.2, 0.45), makeMat(0xFFAAAA));
        udder.position.set(0.1, -0.52, 0); g.add(udder);
    } else if (type === 'sheep') {
        // Fluffy wool body (layered boxes for puffiness)
        const wool = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.88, 0.78), makeMat(0xDDDDCC));
        g.add(wool);
        const woolTop = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.22, 0.65), makeMat(0xE8E8D8));
        woolTop.position.set(0, 0.52, 0); g.add(woolTop);
        // Dark face
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.52), makeMat(0x888877));
        head.position.set(0.65, 0.15, 0); g.add(head);
        // Dark thin legs
        for (const [lx, lz] of [[-0.3,-0.2],[-0.3,0.2],[0.3,-0.2],[0.3,0.2]]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.5, 0.22), makeMat(0x666655));
            leg.position.set(lx, -0.68, lz); g.add(leg);
        }
        // Ears
        const earL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.08), makeMat(0x999988));
        earL.position.set(0.58, 0.38, -0.28); g.add(earL);
        const earR = earL.clone(); earR.position.z = 0.28; g.add(earR);
    } else if (type === 'chicken') {
        // White body (smaller)
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.65, 0.5), makeMat(0xF0F0E8));
        g.add(body);
        // White head
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.42, 0.4), makeMat(0xF0F0E8));
        head.position.set(0.45, 0.28, 0); g.add(head);
        // Red comb
        const comb = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.08), makeMat(0xFF3333));
        comb.position.set(0.42, 0.58, 0); g.add(comb);
        // Red wattle
        const wattle = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.06), makeMat(0xFF4444));
        wattle.position.set(0.65, 0.1, 0); g.add(wattle);
        // Yellow beak
        const beak = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.1), makeMat(0xFFCC44));
        beak.position.set(0.72, 0.28, 0); g.add(beak);
        // Yellow legs (2 legs visible)
        for (const lz of [-0.1, 0.1]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.35, 0.1), makeMat(0xFFCC44));
            leg.position.set(0, -0.5, lz); g.add(leg);
        }
        // Small wings
        for (const side of [-1, 1]) {
            const wing = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.38, 0.1), makeMat(0xE0E0D0));
            wing.position.set(0, 0, side * 0.3); g.add(wing);
        }
    } else if (type === 'fox') {
        // Orange body
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.55, 0.5), makeMat(0xE07030));
        g.add(body);
        // White belly
        const belly = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.3, 0.51), makeMat(0xF5F5E0));
        belly.position.set(0.05, -0.12, 0); g.add(belly);
        // Head (slightly pointy with ears)
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.44, 0.44), makeMat(0xD06828));
        head.position.set(0.58, 0.06, 0); g.add(head);
        // White muzzle
        const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.22, 0.34), makeMat(0xF5F5E0));
        muzzle.position.set(0.82, -0.04, 0); g.add(muzzle);
        // Pointed ears
        for (const ez of [-0.14, 0.14]) {
            const ear = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.24, 0.1), makeMat(0xE07030));
            ear.position.set(0.5, 0.38, ez); g.add(ear);
            const earInner = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.16, 0.06), makeMat(0xFF8888));
            earInner.position.set(0.5, 0.38, ez); g.add(earInner);
        }
        // 4 legs
        for (const [lx, lz] of [[-0.24,-0.16],[-0.24,0.16],[0.24,-0.16],[0.24,0.16]]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.4, 0.17), makeMat(0xCC5522));
            leg.position.set(lx, -0.47, lz); g.add(leg);
        }
        // Bushy white-tipped tail
        const tailBase = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.28), makeMat(0xE07030));
        tailBase.position.set(-0.62, 0.08, 0); tailBase.rotation.z = -0.5; g.add(tailBase);
        const tailTip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.22), makeMat(0xF5F5E0));
        tailTip.position.set(-0.88, 0.22, 0); g.add(tailTip);
    }
    return g;
}

function spawnAnimals() {
    const types = ['pig','pig','cow','cow','sheep','sheep','chicken','chicken','fox'];
    for (let i = 0; i < 14; i++) {
        const x = 10 + Math.random() * 55, z = 30 + Math.random() * 40;
        const h = Math.floor(Math.max(2, Math.min(24, 12 + Math.sin(x*0.05)*4 + Math.cos(z*0.05)*3)));
        if (h <= WATER_LEVEL) continue;
        const type = types[i % types.length];
        const mesh = buildAnimalMesh(type);
        // Offset Y so feet touch ground: body center is at +0.35 above foot level
        const footOffset = type === 'chicken' ? 0.68 : type === 'fox' ? 0.75 : 0.85;
        mesh.position.set(x, h + footOffset, z);
        mesh.rotation.y = Math.random() * Math.PI * 2;
        game.scene.add(mesh);
        game.animals.push({ mesh, type, health: 10, angle: Math.random()*Math.PI*2, fleeing: false, walkPhase: Math.random()*Math.PI*2 });
    }
}
function updateAnimals(dt) {
    game.animals.forEach((a, idx) => {
        if (a.health <= 0) { game.scene.remove(a.mesh); game.animals.splice(idx, 1); game.kills++; return; }
        const speed = a.fleeing ? 0.28 : 0.06;
        // Randomly change direction occasionally
        if (Math.random() < 0.004) a.angle += (Math.random()-0.5) * Math.PI;
        a.mesh.position.x += Math.sin(a.angle) * speed;
        a.mesh.position.z += Math.cos(a.angle) * speed;
        // Keep on terrain surface
        const gx = a.mesh.position.x, gz = a.mesh.position.z;
        const gh = Math.floor(Math.max(2, Math.min(24, 12 + Math.sin(gx*0.05)*4 + Math.cos(gz*0.05)*3)));
        const footOffset = a.type === 'chicken' ? 0.68 : a.type === 'fox' ? 0.75 : 0.85;
        a.mesh.position.y = gh + footOffset;
        // Clamp to world bounds
        a.mesh.position.x = Math.max(2, Math.min(WORLD_SIZE - 2, a.mesh.position.x));
        a.mesh.position.z = Math.max(2, Math.min(WORLD_SIZE - 2, a.mesh.position.z));
        // Face direction of travel
        a.mesh.rotation.y = -a.angle + Math.PI * 0.5;
        // Leg swing animation (swing child meshes that are legs)
        a.walkPhase = (a.walkPhase || 0) + dt * 0.012 * (speed / 0.06);
        const swing = Math.sin(a.walkPhase) * 0.4;
        // Legs are children at indices 2-5 for most animals (after body+head)
        const legStart = a.type === 'chicken' ? 5 : a.type === 'fox' ? 6 : 3;
        a.mesh.children.forEach((child, ci) => {
            if (ci >= legStart && ci < legStart + 4) {
                child.rotation.x = ((ci - legStart) % 2 === 0) ? swing : -swing;
            }
        });
        // Body bob
        if (a.mesh.children[0]) a.mesh.children[0].rotation.z = Math.sin(a.walkPhase * 0.5) * 0.04;
    });
}
function swordAttack() { if (game.swordCooldown > 0) return; game.swordCooldown=480; game.swingTimer=300; AudioEngine.playSound(800, 'sine', 0.15, 0.06); game.animals.forEach(a => { if (game.player.pos.distanceTo(a.mesh.position)<4.5) { a.health-=5; AudioEngine.playSound(180, 'sawtooth', 0.35, 0.09); a.fleeing=true; } }); }

// Cast a ray from the camera centre and return the first solid block hit + the face normal
function castRay() {
    game.raycaster.setFromCamera({ x: 0, y: 0 }, game.camera);
    const meshes = Object.values(WorldRenderer.instances).filter(m => m.count > 0);
    const hits = game.raycaster.intersectObjects(meshes);
    if (!hits.length) return null;
    const hit = hits[0];
    if (hit.distance > REACH) return null;
    // instancedMesh hit — get the world position from the matrix
    const dummy = new THREE.Object3D();
    hit.object.getMatrixAt(hit.instanceId, dummy.matrix);
    dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
    const bx = Math.round(dummy.position.x), by = Math.round(dummy.position.y), bz = Math.round(dummy.position.z);
    return { x: bx, y: by, z: bz, normal: hit.face.normal, distance: hit.distance };
}

function onLeftClick() {
    const sel = HOTBAR[game.slot];
    if (sel.type === 'sword') { swordAttack(); return; }
    const r = castRay();
    if (!r) return;
    game.miningTarget = r;
    game.swingTimer = 200;
    AudioEngine.playSound(100, 'square', 0.08, 0.05);
}

function onRightClick() {
    const r = castRay();
    if (!r) return;
    // ── If right-clicking a label block, open the sound picker for that row ──
    const { x: sx, z: sz } = SEQ_STAGE;
    if (Math.round(r.z) === sz && Math.round(r.x) === sx - 2) {
        for (const [inst, ry] of Object.entries(SEQ_STAGE.rows)) {
            if (Math.round(r.y) === ry) { openSoundPicker(ry); return; }
        }
    }
    const sel = HOTBAR[game.slot];
    if (!BLOCKS[sel.type]) return; // tools can't be placed
    // Place on the face the ray hit
    const nx = Math.round(r.normal.x), ny = Math.round(r.normal.y), nz = Math.round(r.normal.z);
    const px = r.x + nx, py = r.y + ny, pz = r.z + nz;
    // Don't place inside the player
    const pp = game.player.pos;
    if (Math.abs(px - pp.x) < 0.8 && Math.abs(py - (pp.y - 0.9)) < 1.0 && Math.abs(pz - pp.z) < 0.8) return;
    if (game.world[`${px},${py},${pz}`]) return; // already occupied
    placeBlock(px, py, pz, sel.type);
    game.swingTimer = 150;
}

function takeScreenshot() {
    // render one extra frame so the buffer is current
    game.renderer.render(game.scene, game.camera);
    const url = game.renderer.domElement.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `minicraft-${Date.now()}.png`;
    a.click();
}
function fireArrow(charge) { const pwr = Math.min(1.0, charge/1000); if (pwr<0.2) return; AudioEngine.playSound(350, 'triangle', 0.22, 0.08); const dir = new THREE.Vector3(); game.camera.getWorldDirection(dir); const arrow = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.7), new THREE.MeshLambertMaterial({ color: 0x8B6914 })); arrow.position.copy(game.player.pos).add(dir.clone().multiplyScalar(1.5)); game.scene.add(arrow); game.arrows.push({ mesh: arrow, vel: dir.clone().multiplyScalar(0.4+pwr*0.9), life: 5000 }); }
function updateArrows(dt) { for (let i = game.arrows.length-1; i>=0; i--) { const arr = game.arrows[i]; arr.life-=dt; if (arr.life<=0) { game.scene.remove(arr.mesh); game.arrows.splice(i, 1); continue; } arr.vel.y-=0.012; arr.mesh.position.add(arr.vel); if (game.world[`${Math.round(arr.mesh.position.x)},${Math.round(arr.mesh.position.y)},${Math.round(arr.mesh.position.z)}`]) { game.scene.remove(arr.mesh); game.arrows.splice(i, 1); continue; } } }

function buildToolMesh(type) { const g = new THREE.Group(), hM = new THREE.MeshLambertMaterial({ color: 0x6B4F1D }), tM = new THREE.MeshLambertMaterial({ color: 0xDDDDDD }); if (type === 'sword') { const b = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.3, 0.04), tM); b.position.y = 0.8; g.add(b); const guard = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.1), hM); guard.position.y = 0.2; g.add(guard); } else if (type === 'pickaxe') { const h = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.2, 0.08), hM); g.add(h); const head = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.12, 0.12), tM); head.position.y = 0.6; g.add(head); } else if (type === 'bow') { const bM = new THREE.MeshLambertMaterial({ color: 0x8B4513 }); const t = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.04, 8, 12, Math.PI), bM); t.rotation.z = -Math.PI/2; g.add(t); } return g; }
function updateHandItem() { if (!game.handGroup) return; if (game.handItem) game.handGroup.remove(game.handItem); const sel = HOTBAR[game.slot]; if (BLOCKS[sel.type]) { const m = new THREE.Mesh(BOX_GEO, MATS[sel.type]); m.scale.set(0.4, 0.4, 0.4); game.handItem = m; } else game.handItem = buildToolMesh(sel.type); game.handGroup.add(game.handItem); game.handGroup.position.set(0.6, -0.5, -0.8); }
function isCollidingAt(x, y, z, rad) {
    // Player body spans from the feet (~1.7 below the eye) up to head height (eye level = y).
    for (const ox of [-rad, rad]) for (const oz of [-rad, rad]) for (const oy of [0, -1, -1.7]) {
        const b = game.world[`${Math.round(x + ox)},${Math.round(y + oy)},${Math.round(z + oz)}`];
        if (b && b !== 'water') return true;
    }
    return false;
}

function updatePlayer(dt) {
    const p = game.player, f = new THREE.Vector3(), r = new THREE.Vector3(); game.camera.getWorldDirection(f); f.y = 0; f.normalize(); r.crossVectors(f, new THREE.Vector3(0, 1, 0)); const m = new THREE.Vector3(); if (game.keys['w']) m.add(f); if (game.keys['s']) m.sub(f); if (game.keys['a']) m.sub(r); if (game.keys['d']) m.add(r); if (m.lengthSq()>0) m.normalize().multiplyScalar(MOVE_SPEED);
    p.vel.y += (p.vel.y < 0 ? -0.065 : -0.028); if (p.vel.y < -1.2) p.vel.y = -1.2; if (game.keys[' '] && p.onGround) { p.vel.y = JUMP_FORCE; p.onGround = false; } p.pos.y += p.vel.y; p.onGround = false; const rad = 0.3; for (let ox of [-rad, rad]) for (let oz of [-rad, rad]) { const bx = Math.round(p.pos.x+ox), by = Math.round(p.pos.y-1.8), bz = Math.round(p.pos.z+oz), b = game.world[`${bx},${by},${bz}`]; if (b && b !== 'water' && p.vel.y < 0) { p.pos.y = by+0.5+1.72; p.vel.y = 0; p.onGround = true; } } p.pos.x += m.x; if (isCollidingAt(p.pos.x, p.pos.y, p.pos.z, rad)) p.pos.x -= m.x; p.pos.z += m.z; if (isCollidingAt(p.pos.x, p.pos.y, p.pos.z, rad)) p.pos.z -= m.z; p.pos.x = Math.max(0.6, Math.min(WORLD_SIZE - 0.6, p.pos.x)); p.pos.z = Math.max(0.6, Math.min(WORLD_SIZE - 0.6, p.pos.z)); game.camera.position.copy(p.pos); game.camera.rotation.order = 'YXZ'; game.camera.rotation.y = p.rotY; game.camera.rotation.x = p.rotX;
    const aS = AudioEngine.initialized ? (audioCtx.state === 'running' ? '🔊' : '🔇') : '🔈 CLICK SCREEN'; let mT = ""; if (game.miningTarget) { const t = game.miningTarget, bV = game.world[`${t.x},${t.y},${t.z}`], h = BLOCKS[bV]?.hardness || 1; mT = ` | MINING: ${Math.floor((game.miningProgress/h)*100)}%`; } let sS = ""; if (AudioEngine.sampleStatus) sS = ` | 🥁 K:${AudioEngine.sampleStatus.drum_kick} S:${AudioEngine.sampleStatus.drum_snare} H:${AudioEngine.sampleStatus.drum_hihat}`;
    const aimedStep = xToStep(p.pos.x); const slotStr = aimedStep !== null ? ` | SLOT:${aimedStep + 1}` : ''; document.getElementById('coords').textContent = `X:${Math.round(p.pos.x)} Y:${Math.round(p.pos.y)} Z:${Math.round(p.pos.z)}${slotStr} | ${aS}${mT}${sS}`; document.getElementById('mode').textContent = p.onGround ? 'WALKING' : 'FALLING'; document.getElementById('animalCount').textContent = `ANIMALS: ${game.animals.length}`;
    if (game.swordCooldown > 0) game.swordCooldown -= dt; if (game.bowCharge > 0) game.bowCharge += dt; if (game.keys['mousedown_0'] && game.miningTarget) { const t = game.miningTarget, bV = game.world[`${t.x},${t.y},${t.z}`], bD = BLOCKS[bV]; if (bD) { let s = (bD.tool === 'pickaxe' && HOTBAR[game.slot].type === 'pickaxe') ? 5.0 : 1.0; game.miningProgress += (dt/1000)*s; game.swingTimer = 100; AudioEngine.playSound(100 + Math.random()*50, 'square', 0.05, 0.02); WorldRenderer.updateCracks(game.miningProgress, bD.hardness); if (game.miningProgress >= bD.hardness) { removeBlock(t.x, t.y, t.z); game.miningTarget = null; game.miningProgress = 0; WorldRenderer.updateCracks(0, 1); } } } else { game.miningTarget = null; game.miningProgress = 0; WorldRenderer.updateCracks(0, 1); }
}

function updateParam(inst, key, val) { game.params[inst][key] = parseFloat(val); }
function saveSequencer() { localStorage.setItem('mc808_seq', JSON.stringify(seqData)); localStorage.setItem('mc808_params', JSON.stringify(game.params)); console.log("Beat Saved."); }
function loadSequencer() { const s = localStorage.getItem('mc808_seq'), p = localStorage.getItem('mc808_params'); if (s) seqData = JSON.parse(s); if (p) game.params = JSON.parse(p); }

// ── Full game save / load (world + player + inventory + beats) ──
function saveGame() {
    try {
        const data = {
            world: game.world,
            drumBlocks: [...game.drumBlocks],
            player: { x: game.player.pos.x, y: game.player.pos.y, z: game.player.pos.z, rotX: game.player.rotX, rotY: game.player.rotY },
            hotbar: HOTBAR, slot: game.slot, seq: seqData, params: game.params
        };
        localStorage.setItem('mc808_save', JSON.stringify(data));
        flashMenuStatus('GAME SAVED ✓');
        return true;
    } catch (e) { flashMenuStatus('SAVE FAILED: ' + e.message); return false; }
}
function loadGame() {
    const raw = localStorage.getItem('mc808_save'); if (!raw) return false;
    try {
        const d = JSON.parse(raw);
        if (d.world) {
            game.world = d.world;
            // If the stage frame doesn't exist (old save), rebuild it without clearing user-placed slots
            const topBar = `${SEQ_STAGE.x},18,${SEQ_STAGE.z}`;
            if (!game.world[topBar]) generateSeqStage();
        }
        if (d.drumBlocks) game.drumBlocks = new Set(d.drumBlocks);
        if (d.player) { game.player.pos.set(d.player.x, d.player.y, d.player.z); game.player.rotX = d.player.rotX; game.player.rotY = d.player.rotY; }
        if (d.hotbar) HOTBAR = d.hotbar;
        if (typeof d.slot === 'number') game.slot = d.slot;
        if (d.params) { for (const [k, v] of Object.entries(d.params)) { game.params[k] = Object.assign({ attack:0, reverb:0, delay:0 }, game.params[k] || {}, v); } }
        WorldRenderer.dirty = true;
        return true;
    } catch (e) { console.warn('Load failed:', e); return false; }
}
function flashMenuStatus(msg) { const el = document.getElementById('menuStatus'); if (el) { el.textContent = msg; el.style.opacity = '1'; clearTimeout(flashMenuStatus._t); flashMenuStatus._t = setTimeout(() => { el.style.opacity = '0'; }, 2000); } }

// ── Pause menu ──
function openMenu() { game.menuOpen = true; document.exitPointerLock(); document.getElementById('menuOverlay').style.display = 'flex'; }
function closeMenu() { game.menuOpen = false; document.getElementById('menuOverlay').style.display = 'none'; document.getElementById('gameCanvas').requestPointerLock(); }
function exitToMenu() { saveGame(); game.menuOpen = false; document.getElementById('menuOverlay').style.display = 'none'; document.exitPointerLock(); document.getElementById('lockNotice').style.display = 'flex'; }

function buildSequencerUI() {
    const g = document.getElementById('seqGrid'); g.innerHTML = '';
    const insts = ['drum_kick', 'drum_snare', 'drum_hihat', 'drum_clap'];
    const lbls  = ['BASS DRUM', 'SNARE', 'HI-HAT', 'CLAP'];
    const lblClrs = ['#f66', '#ff4', '#4ff', '#f4f'];

    // ── Helper: render knob-style miniature param strip ──
    function makeParamStrip(inst) {
        const p = game.params[inst] = game.params[inst] || { tuning:1, attack:0, decay:0.2, reverb:0, delay:0 };
        const strip = document.createElement('div');
        strip.style.cssText = 'display:flex;gap:6px;margin-top:4px;align-items:center;flex-wrap:wrap;';
        const knobs = [
            { key:'attack',  label:'ATK', min:0, max:0.5,  step:0.01, fmt: v => (v*1000).toFixed(0)+'ms' },
            { key:'decay',   label:'DCY', min:0.01, max:1.5, step:0.01, fmt: v => (v*1000).toFixed(0)+'ms' },
            { key:'reverb',  label:'RVB', min:0, max:1,    step:0.01, fmt: v => (v*100).toFixed(0)+'%' },
            { key:'delay',   label:'DLY', min:0, max:1,    step:0.01, fmt: v => (v*100).toFixed(0)+'%' },
        ];
        knobs.forEach(kn => {
            const wrap = document.createElement('div');
            wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;min-width:38px;';
            const val = document.createElement('span');
            val.style.cssText = 'font-size:9px;color:#bbb;margin-bottom:1px;';
            val.textContent = kn.fmt(p[kn.key]);
            const inp = document.createElement('input');
            inp.type='range'; inp.min=kn.min; inp.max=kn.max; inp.step=kn.step;
            inp.value=p[kn.key];
            inp.style.cssText = 'width:44px;height:14px;accent-color:#0af;cursor:pointer;';
            inp.oninput = (e) => { p[kn.key] = parseFloat(e.target.value); val.textContent = kn.fmt(p[kn.key]); };
            const lbl = document.createElement('span');
            lbl.style.cssText = 'font-size:8px;color:#666;letter-spacing:1px;';
            lbl.textContent = kn.label;
            wrap.appendChild(val); wrap.appendChild(inp); wrap.appendChild(lbl);
            strip.appendChild(wrap);
        });
        return strip;
    }

    insts.forEach((inst, row) => {
        const ry = SEQ_STAGE.rows[inst];
        const soundId = (game.rowSounds && game.rowSounds[ry]) || inst;
        const soundMeta = SAMPLE_CATALOG.find(s => s.id === soundId);
        const soundName = soundMeta ? soundMeta.name : lbls[row];

        const l = document.createElement('div');
        l.className = 'seq-row-label'; l.style.color = lblClrs[row];
        // Sound name is clickable; label is not
        const nameSpan = document.createElement('span');
        nameSpan.style.cssText = 'font-size:12px;display:block;font-weight:bold;';
        nameSpan.textContent = lbls[row];
        const soundSpan = document.createElement('span');
        soundSpan.style.cssText = 'font-size:9px;color:#6cf;display:block;cursor:pointer;text-decoration:underline;letter-spacing:0;';
        soundSpan.textContent = soundName;
        soundSpan.onclick = (e) => { e.stopPropagation(); openSoundPicker(ry); };
        l.appendChild(nameSpan);
        l.appendChild(soundSpan);
        l.appendChild(makeParamStrip(inst));
        g.appendChild(l);

        for (let i = 0; i < 16; i++) {
            if (i > 0 && i % 4 === 0) { const d = document.createElement('div'); d.className = 'seq-divider'; g.appendChild(d); }
            const bx = SEQ_STAGE.x + i, by = ry, bz = SEQ_STAGE.z;
            const key = `${bx},${by},${bz}`;
            const b = document.createElement('div');
            b.className = `seq-btn${game.drumBlocks.has(key) ? ' active' : ''} step-${i}`;
            b.dataset.inst = inst; b.dataset.step = i;
            b.onclick = () => {
                AudioEngine.init();
                if (game.world[key]) { removeBlock(bx, by, bz); b.classList.remove('active'); }
                else { placeBlock(bx, by, bz, inst); b.classList.add('active'); AudioEngine.playSample(soundId, audioCtx.currentTime); }
            };
            g.appendChild(b);
        }
    });
}

function openSequencer() {
    game.seqOpen = true;
    document.exitPointerLock();
    document.getElementById('sequencerOverlay').style.display = 'flex';
    document.getElementById('sequencerOverlay').style.flexDirection = 'column';
    document.body.classList.add('seq-open');
    buildSequencerUI();
    document.getElementById('bpmDisplay').textContent = AudioEngine.bpm;
}
function closeSequencer() {
    game.seqOpen = false;
    document.getElementById('sequencerOverlay').style.display = 'none';
    document.body.classList.remove('seq-open');
    document.getElementById('gameCanvas').requestPointerLock();
}

function setBpm(val) {
    AudioEngine.bpm = Math.max(60, Math.min(240, val));
    document.getElementById('bpmDisplay').textContent = AudioEngine.bpm;
}

function onKeyDown(e) { const k = e.key.toLowerCase(); game.keys[k] = true; if (k === 'e') { game.invOpen = !game.invOpen; const el = document.getElementById('inventoryOverlay'); if (game.invOpen) { document.exitPointerLock(); el.style.display = 'grid'; buildInventoryUI(); } else { el.style.display = 'none'; document.getElementById('gameCanvas').requestPointerLock(); } } if (k === 'r') { game.seqOpen ? closeSequencer() : openSequencer(); } if (k === 'p') { AudioEngine.init(); AudioEngine.toggleSequencer(); } if (k === 'm') { game.menuOpen ? closeMenu() : openMenu(); } if (k === 'g') { toggleStepGuide(); } const n = parseInt(e.key); if (n >= 1 && n <= 9) { game.slot = n - 1; updateHotbarUI(); updateHandItem(); } else if (e.key === '0') { game.slot = 9; updateHotbarUI(); updateHandItem(); } }
function onMouseMove(e) { if (game.mouseLocked && !game.invOpen && !game.seqOpen) { game.player.rotY -= e.movementX * 0.002; game.player.rotX -= e.movementY * 0.002; game.player.rotX = Math.max(-Math.PI/2, Math.min(Math.PI/2, game.player.rotX)); } }
function onMouseDown(e) { if (game.mouseLocked && !game.invOpen && !game.seqOpen && !game.menuOpen) { if (e.button === 0) { game.keys['mousedown_0'] = true; onLeftClick(); } if (e.button === 2) { if (HOTBAR[game.slot].type === 'bow') game.bowCharge = 1; else onRightClick(); } } }
function onMouseUp(e) { if (e.button === 0) game.keys['mousedown_0'] = false; if (e.button === 2 && game.bowCharge > 0) { fireArrow(game.bowCharge); game.bowCharge = 0; game.swingTimer = 200; } }

function buildInventoryUI() { const el = document.getElementById('inventoryOverlay'); el.innerHTML = ''; [...Object.keys(BLOCKS), 'sword', 'bow', 'pickaxe'].forEach(type => { if (type === 'water' || type === 'bedrock') return; const item = document.createElement('div'); item.className = 'inv-slot'; const emoji = HOTBAR.find(h => h.type === type)?.emoji || '🧱'; item.innerHTML = `${emoji}<div>${type}</div>`; item.onclick = () => { HOTBAR[game.slot] = { type, emoji, label: type }; buildHotbarUI(); updateHandItem(); game.invOpen = false; el.style.display = 'none'; document.getElementById('gameCanvas').requestPointerLock(); }; el.appendChild(item); }); }
function updateHotbarUI() { document.querySelectorAll('.slot').forEach((el, i) => { el.classList.toggle('active', i === game.slot); }); if (document.getElementById('itemLabel')) document.getElementById('itemLabel').textContent = HOTBAR[game.slot].label; }
function buildHotbarUI() { const bar = document.getElementById('hotbar'); bar.innerHTML = ''; HOTBAR.forEach((item, i) => { const slot = document.createElement('div'); slot.className = 'slot' + (i === game.slot ? ' active' : ''); slot.innerHTML = `<span class="slot-key">${i + 1}</span>${item.emoji}`; slot.addEventListener('click', () => { game.slot = i; updateHotbarUI(); updateHandItem(); }); bar.appendChild(slot); }); updateHotbarUI(); }

// ── Step-guide helpers ──────────────────────────────────────────────────────

// Colours for steps 0-15 cycling through a warm rainbow
const STEP_COLORS = [
    0xff2200,0xff4400,0xff6600,0xff8800,
    0xffaa00,0xffcc00,0xffee00,0xccff00,
    0x88ff00,0x00ff88,0x00ffcc,0x00ccff,
    0x0088ff,0x0044ff,0x8800ff,0xff00cc
];

function initBeatPlane() {
    // Translucent vertical panel that sweeps X columns during playback
    const geo = new THREE.PlaneGeometry(1, 30);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff6600, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false });
    game.beatPlane = new THREE.Mesh(geo, mat);
    game.beatPlane.rotation.y = Math.PI / 2; // face along Z axis
    game.beatPlane.visible = false;
    game.scene.add(game.beatPlane);
}

function toggleStepGuide() {
    if (game.guideVisible) {
        // Remove existing markers
        game.guideMarkers.forEach(m => game.scene.remove(m));
        game.guideMarkers = [];
        game.guideVisible = false;
        return;
    }
    // Spawn 16 coloured pillars above the physical sequencer stage slots
    const pz = SEQ_STAGE.z;
    for (let step = 0; step < 16; step++) {
        const px = SEQ_STAGE.x + step;
        let groundY = SEQ_STAGE.rows.drum_clap + 1; // above top row
        // Pillar: 1 block wide, 3 tall, coloured by step
        const mat = new THREE.MeshBasicMaterial({ color: STEP_COLORS[step], transparent: true, opacity: 0.85 });
        for (let h = 0; h < 3; h++) {
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), mat);
            mesh.position.set(px, groundY + h, pz);
            game.scene.add(mesh);
            game.guideMarkers.push(mesh);
        }
        // Canvas label floating above pillar: "1" through "16"
        const canvas = document.createElement('canvas');
        canvas.width = 64; canvas.height = 64;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#000000aa';
        ctx.fillRect(0, 0, 64, 64);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 36px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(step + 1, 32, 32);
        const tex = new THREE.CanvasTexture(canvas);
        const labelMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
        const label = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), labelMat);
        label.position.set(px, groundY + 3.7, pz);
        label.rotation.y = Math.PI; // face +Z
        game.scene.add(label);
        game.guideMarkers.push(label);
    }
    game.guideVisible = true;
}

function updateBeatPlane(step) {
    if (!game.beatPlane) return;
    if (!AudioEngine.isPlaying) { game.beatPlane.visible = false; return; }
    // Position at the step's X column, centred in the world Z
    const pz = game.player.pos.z;
    game.beatPlane.position.set(SEQ_STAGE.x + step, 15.5, SEQ_STAGE.z);
    game.beatPlane.material.color.setHex(STEP_COLORS[step]);
    game.beatPlane.material.opacity = 0.22;
    game.beatPlane.visible = true;
}

// Returns the sequencer step (0-15) when near the stage, null otherwise
function xToStep(x) { const s = Math.round(x) - SEQ_STAGE.x; return (s >= 0 && s <= 15) ? s : null; }

function animate() { requestAnimationFrame(animate); const now = performance.now(), dt = now - game.lastTime; game.lastTime = now; game.fpsFrames++; game.fpsAccum += dt; if (game.fpsAccum >= 1000) { document.getElementById('fps').textContent = `FPS: ${game.fpsFrames}`; game.fpsFrames = 0; game.fpsAccum = 0; } updatePlayer(dt); updateAnimals(dt); updateArrows(dt); WorldRenderer.update(); if (AudioEngine.isPlaying) { const step = (AudioEngine.currentStep - 1 + 16) % 16; if (game.seqOpen) { document.querySelectorAll('.seq-btn').forEach(b => b.classList.remove('playhead')); document.querySelectorAll(`.step-${step}`).forEach(b => b.classList.add('playhead')); } updateBeatPlane(step); } else if (game.beatPlane) { game.beatPlane.visible = false; } if (game.handGroup) { const p = game.player, time = now * 0.005, isM = game.keys['w'] || game.keys['s'] || game.keys['a'] || game.keys['d']; let bX = (p.onGround && isM) ? Math.sin(time) * 0.05 : Math.sin(time * 0.5) * 0.01, bY = (p.onGround && isM) ? Math.abs(Math.cos(time * 1.2)) * 0.05 : Math.cos(time * 0.5) * 0.01; let sR = (game.swingTimer > 0) ? (game.swingTimer -= dt, Math.sin((game.swingTimer/300) * Math.PI) * 1.2) : 0, dZ = (game.bowCharge > 0) ? Math.min(0.4, game.bowCharge / 1000 * 0.4) : 0; game.handGroup.position.set(0.6 + bX, -0.5 + bY, -0.8 + dZ); game.handGroup.rotation.set(sR, 0, sR * 0.5); } game.renderer.render(game.scene, game.camera); }

function init() {
    const canvas = document.getElementById('gameCanvas'); canvas.width = window.innerWidth; canvas.height = window.innerHeight;
    game.scene = new THREE.Scene(); game.scene.background = new THREE.Color(0x87CEEB); game.scene.fog = new THREE.Fog(0x87CEEB, 24, 52);
    game.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 300);
    game.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }); game.renderer.setSize(window.innerWidth, window.innerHeight); game.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    game.scene.add(new THREE.AmbientLight(0xffffff, 0.72)); const sun = new THREE.DirectionalLight(0xfffaee, 0.95); sun.position.set(40, 80, 30); game.scene.add(sun);
    game.ghostMesh = new THREE.Mesh(new THREE.BoxGeometry(1.04, 1.04, 1.04), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false })); game.scene.add(game.ghostMesh);
    game.handGroup = new THREE.Group(); game.camera.add(game.handGroup); game.scene.add(game.camera);
    buildMaterials(); WorldRenderer.init(); generateWorld(); spawnAnimals(); loadSequencer(); const restored = loadGame(); refreshSeqLabels(); buildHotbarUI(); updateHandItem(); WorldRenderer.dirty = true; initBeatPlane();
    document.addEventListener('keydown', onKeyDown); document.addEventListener('keyup', e => { game.keys[e.key.toLowerCase()] = false; }); document.addEventListener('mousemove', onMouseMove); canvas.addEventListener('mousedown', onMouseDown); window.addEventListener('mouseup', onMouseUp); canvas.addEventListener('contextmenu', e => e.preventDefault());
    const notice = document.getElementById('lockNotice'); notice.onclick = () => { AudioEngine.init(); canvas.requestPointerLock(); notice.style.display = 'none'; };
    document.addEventListener('pointerlockchange', () => { game.mouseLocked = document.pointerLockElement === canvas; if (!game.mouseLocked && !game.invOpen && !game.seqOpen && !game.menuOpen) notice.style.display = 'flex'; });
    // scroll-to-change-slots removed
    window.addEventListener('resize', () => { game.camera.aspect = window.innerWidth / window.innerHeight; game.camera.updateProjectionMatrix(); game.renderer.setSize(window.innerWidth, window.innerHeight); });
    if (!restored) game.player.pos.y = 20; animate();
    document.getElementById('menuResume').onclick = (e) => { e.stopPropagation(); closeMenu(); };
    document.getElementById('menuSave').onclick = (e) => { e.stopPropagation(); saveGame(); };
    document.getElementById('menuExit').onclick = (e) => { e.stopPropagation(); exitToMenu(); };
    document.getElementById('playBtn').onclick = (e) => { e.stopPropagation(); AudioEngine.init(); AudioEngine.toggleSequencer(); };
    document.getElementById('testAudio').onclick = (e) => { e.stopPropagation(); AudioEngine.testBeep(); };
    document.getElementById('closeSeq').onclick   = (e) => { e.stopPropagation(); closeSequencer(); };
    document.getElementById('clearSeq').onclick   = (e) => { e.stopPropagation(); const { x: sx, z: sz, rows } = SEQ_STAGE; for (let s = 0; s < 16; s++) for (const ry of Object.values(rows)) removeBlock(sx + s, ry, sz); if (game.seqOpen) buildSequencerUI(); };
    document.getElementById('patA').onclick       = (e) => { e.stopPropagation(); /* physical world is the pattern — PAT A/B reserved for future */ document.getElementById('patA').classList.add('active'); document.getElementById('patB').classList.remove('active'); };
    document.getElementById('patB').onclick       = (e) => { e.stopPropagation(); document.getElementById('patB').classList.add('active'); document.getElementById('patA').classList.remove('active'); };
    document.getElementById('bpmDown').onclick    = (e) => { e.stopPropagation(); setBpm(AudioEngine.bpm - 5); };
    document.getElementById('bpmUp').onclick      = (e) => { e.stopPropagation(); setBpm(AudioEngine.bpm + 5); };
}
init();
