"use strict";

/*
 * Synthesized sound effects (Web Audio, no samples).
 *
 * Browsers only allow audio after a user gesture, so nothing plays until the
 * first key press or tap; Sfx.unlock() is wired to those in app.js.
 */
const Sfx = (() => {
  let ctx = null;
  let out = null;
  let enabled = true;

  // DTMF: each phone key is a low "row" tone plus a high "column" tone.
  const DTMF = {
    1: [697, 1209], 2: [697, 1336], 3: [697, 1477],
    4: [770, 1209], 5: [770, 1336], 6: [770, 1477],
    7: [852, 1209], 8: [852, 1336], 9: [852, 1477],
    0: [941, 1336],
  };

  // 16 steps of a major pentatonic scale from E4: one per high nibble.
  const PENTA = [0, 2, 4, 7, 9];
  const stepFreq = step =>
    329.63 * 2 ** ((PENTA[step % 5] + 12 * Math.floor(step / 5)) / 12);

  function unlock() {
    if (!ctx) {
      ctx = new AudioContext();
      const comp = ctx.createDynamicsCompressor();
      out = ctx.createGain();
      out.gain.value = 0.35;
      out.connect(comp).connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume();
  }

  const live = () => enabled && ctx && ctx.state === "running";

  /* One oscillator through an envelope (and optionally a lowpass). */
  function tone({ freq, type = "square", dur = 0.08, vol = 0.3, at = 0,
                  slideTo = null, attack = 0.004, lowpass = null }) {
    const t0 = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = osc.connect(env);
    if (lowpass) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.setValueAtTime(lowpass[0], t0);
      f.frequency.exponentialRampToValueAtTime(lowpass[1], t0 + dur);
      node = node.connect(f);
    }
    node.connect(out);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function dtmf(d, dur = 0.06, vol = 0.12, at = 0) {
    const pair = DTMF[d];
    if (!pair) return;
    for (const f of pair) tone({ freq: f, type: "sine", dur, vol, at });
  }

  return {
    unlock,
    setEnabled(v) { enabled = v; },

    /* Correct digit typed */
    key(d) { if (live()) dtmf(d); },

    /* Answer complete. value/max place the pitch; fast = under target time. */
    hit(value, max, fast) {
      if (!live()) return;
      const f = stepFreq(Math.min(15, Math.floor((value / max) * 16)));
      if (fast) {
        tone({ freq: f, type: "square", dur: 0.06, vol: 0.18 });
        tone({ freq: f * 2, type: "triangle", dur: 0.09, vol: 0.2, at: 0.055 });
      } else {
        tone({ freq: f, type: "triangle", dur: 0.16, vol: 0.18, lowpass: [1800, 500] });
      }
    },

    miss() {
      if (!live()) return;
      tone({ freq: 196, type: "square", dur: 0.28, vol: 0.16, slideTo: 98, lowpass: [2200, 400] });
      tone({ freq: 185, type: "sawtooth", dur: 0.28, vol: 0.1, slideTo: 92, lowpass: [2200, 400] });
    },

    /* One digit of the post-miss answer replay */
    hint(d) { if (live()) dtmf(d, 0.2, 0.14); },

    /* New item joins the pool: sonar ping */
    newContact() {
      if (!live()) return;
      tone({ freq: 1320, type: "sine", dur: 0.05, vol: 0.18 });
      tone({ freq: 880, type: "sine", dur: 0.6, vol: 0.12, at: 0.04, attack: 0.01 });
    },

    /* Mode switch: engine-start sweep, then two ready beeps */
    arm() {
      if (!live()) return;
      tone({ freq: 55, type: "sawtooth", dur: 0.5, vol: 0.2, slideTo: 220, attack: 0.05, lowpass: [200, 1400] });
      tone({ freq: 880, type: "square", dur: 0.05, vol: 0.12, at: 0.55 });
      tone({ freq: 880, type: "square", dur: 0.05, vol: 0.12, at: 0.68 });
    },

    /* Streak milestone: rising arpeggio, longer for bigger streaks */
    streak(n) {
      if (!live()) return;
      const notes = Math.min(8, 3 + Math.floor(n / 10));
      for (let k = 0; k < notes; k++) {
        tone({ freq: stepFreq(5 + k), type: "square", dur: 0.07, vol: 0.12, at: k * 0.06 });
      }
    },

    /* An item reached the mastered box for the first time */
    mastered() {
      if (!live()) return;
      tone({ freq: 1046.5, type: "triangle", dur: 0.25, vol: 0.18 });
      tone({ freq: 1568, type: "triangle", dur: 0.45, vol: 0.18, at: 0.1 });
    },

    /* Toggle confirmation */
    blip() { if (live()) tone({ freq: 1200, type: "square", dur: 0.04, vol: 0.12 }); },
  };
})();
