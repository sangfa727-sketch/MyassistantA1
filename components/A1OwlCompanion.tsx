"use client";

// A1's second character: the baby owl accountant. The artwork is the
// exact generated character (fur, colors, details identical to the
// approved concept), cut out with transparency and brought to life
// with pose changes + gentle motion — greeting wave, listening tilt,
// writing while thinking, celebrate when the answer arrives, dozing
// off when idle, and a hands-behind-back stroll.
import { useEffect, useRef, useState } from "react";
import { OWL_BLINK, OWL_BLINKHALF, OWL_CELEBRATE, OWL_DOZE, OWL_IDLE, OWL_WAVE, OWL_WAVE2, OWL_WAVE3, OWL_WALKRIGHT, OWL_WALKLEFT, OWL_WRITING,
  OWL_WAVEF1, OWL_WAVEF2, OWL_WAVEF3, OWL_WAVEF4, OWL_WAVEF5, OWL_WAVEF6,
  OWL_WALKR1, OWL_WALKR2, OWL_WALKR3, OWL_WALKR4, OWL_WALKR5, OWL_WALKR6,
  OWL_WALKL1, OWL_WALKL2, OWL_WALKL3, OWL_WALKL4, OWL_WALKL5, OWL_WALKL6 } from "./owl-poses";

export type OwlState = "idle" | "listening" | "thinking" | "speaking";
type Pose = "idle" | "wave" | "writing" | "celebrate" | "doze" | "stroll";

const POSE_SRC: Record<Exclude<Pose, "stroll"> | "blink" | "wave2" | "wave3" | "walkright" | "walkleft" | "blinkhalf" | `wavef${1|2|3|4|5|6}` | `walkr${1|2|3|4|5|6}` | `walkl${1|2|3|4|5|6}`, string> = {
  idle: OWL_IDLE,
  blink: OWL_BLINK,
  wave: OWL_WAVE,
  wave2: OWL_WAVE2,
  wave3: OWL_WAVE3,
  writing: OWL_WRITING,
  celebrate: OWL_CELEBRATE,
  doze: OWL_DOZE,
  walkright: OWL_WALKRIGHT,
  walkleft: OWL_WALKLEFT,
  blinkhalf: OWL_BLINKHALF,
  wavef1: OWL_WAVEF1, wavef2: OWL_WAVEF2, wavef3: OWL_WAVEF3,
  wavef4: OWL_WAVEF4, wavef5: OWL_WAVEF5, wavef6: OWL_WAVEF6,
  walkr1: OWL_WALKR1, walkr2: OWL_WALKR2, walkr3: OWL_WALKR3,
  walkr4: OWL_WALKR4, walkr5: OWL_WALKR5, walkr6: OWL_WALKR6,
  walkl1: OWL_WALKL1, walkl2: OWL_WALKL2, walkl3: OWL_WALKL3,
  walkl4: OWL_WALKL4, walkl5: OWL_WALKL5, walkl6: OWL_WALKL6,
};

export default function A1OwlCompanion({ state }: { state: OwlState }) {
  const [pose, setPose] = useState<Pose>("wave"); // greeting on appear
  const [strollX, setStrollX] = useState(0);
  const [facing, setFacing] = useState(1);
  const prevState = useRef(state);
  const timers = useRef<number[]>([]);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };
  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  // State-driven poses; celebrate when thinking finishes (answer lands).
  useEffect(() => {
    const prev = prevState.current;
    prevState.current = state;
    clearTimers();
    if (state === "thinking") { setPose("writing"); return; }
    if (state === "listening") { setPose("idle"); return; }
    if (state === "speaking") { setPose("wave"); return; }
    if (prev === "thinking") {
      setPose("celebrate");
      later(() => setPose("idle"), 1900);
      return;
    }
    // Idle scheduler: a little behavior every 6–11s, night = sleepier.
    let alive = true;
    const schedule = (first: boolean) => {
      const hour = new Date().getHours();
      const night = hour >= 21 || hour < 5;
      const gap = first ? 2400 : (night ? 8000 : 5500) + Math.random() * 4500;
      later(() => {
        if (!alive) return;
        const pool: Pose[] = night
          ? ["doze", "doze", "idle", "stroll"]
          : ["wave", "stroll", "doze", "idle", "celebrate"];
        const next = pool[Math.floor(Math.random() * pool.length)];
        setPose(next);
        if (next === "stroll") {
          // Walk right, turn, walk left, come back to center.
          setFacing(1); setStrollX(46);
          later(() => { setFacing(-1); setStrollX(-46); }, 2100);
          later(() => { setFacing(1); setStrollX(0); }, 4200);
          later(() => { setPose("idle"); schedule(false); }, 5400);
        } else if (next === "doze") {
          later(() => { setPose("celebrate"); }, 3600); // jerk awake
          later(() => { setPose("idle"); schedule(false); }, 4400);
        } else {
          later(() => { setPose("idle"); schedule(false); }, next === "celebrate" ? 1700 : 2300);
        }
      }, gap);
    };
    schedule(pose === "wave");
    return () => { alive = false; clearTimers(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Press-and-hold poke arrives as a1:poke on the stage (same as robot).
  const stageRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onPoke = () => {
      setPose("celebrate");
      window.setTimeout(() => setPose((p) => (p === "celebrate" ? "idle" : p)), 1500);
    };
    el.addEventListener("a1:poke", onPoke);
    return () => el.removeEventListener("a1:poke", onPoke);
  }, []);

  // Blinking + wing-only waving: swap frames, body stays still.
  const [blinkStep, setBlinkStep] = useState(0); // 0 open, 1 half, 2 closed
  const [waveFrame, setWaveFrame] = useState(0);
  useEffect(() => {
    let t: number;
    const loop = () => {
      t = window.setTimeout(() => {
        setBlinkStep(1);
        window.setTimeout(() => setBlinkStep(2), 75);
        window.setTimeout(() => setBlinkStep(1), 185);
        window.setTimeout(() => setBlinkStep(0), 260);
        loop();
      }, 2400 + Math.random() * 2800);
    };
    loop();
    return () => window.clearTimeout(t);
  }, []);
  useEffect(() => {
    if (pose !== "wave") return;
    const id = window.setInterval(() => setWaveFrame((f) => (f + 1) % 10), 135);
    return () => window.clearInterval(id);
  }, [pose]);
  const waveFrames = ["wavef1","wavef2","wavef3","wavef4","wavef5","wavef6","wavef5","wavef4","wavef3","wavef2"] as const;
  const [walkFrame, setWalkFrame] = useState(0);
  useEffect(() => {
    if (pose !== "stroll") return;
    const id = window.setInterval(() => setWalkFrame((f) => (f + 1) % 6), 150);
    return () => window.clearInterval(id);
  }, [pose]);
  const walkFrames = facing === 1
    ? (["walkr1","walkr2","walkr3","walkr4","walkr5","walkr6"] as const)
    : (["walkl1","walkl2","walkl3","walkl4","walkl5","walkl6"] as const);
  const active =
    pose === "wave" ? waveFrames[waveFrame]
    : pose === "stroll" ? walkFrames[walkFrame]
    : pose === "idle" && blinkStep === 2 ? "blink"
    : pose === "idle" && blinkStep === 1 ? "blinkhalf"
    : pose;
  return (
    <span ref={stageRef} className="a1-owl-stage" aria-hidden="true">
      <span className="a1-owl-sparkles" aria-hidden="true">
        <i className="sp1">✦</i><i className="sp2">✦</i><i className="sp3">💙</i><i className="sp4">✦</i>
      </span>
      <span
        className={`a1-owl-motion owl-${pose} owl-state-${state}`}
        style={{ transform: `translateX(${pose === "stroll" ? strollX : 0}px)` }}
      >
        <span className="a1-owl-body">
          {(Object.keys(POSE_SRC) as (keyof typeof POSE_SRC)[]).map((key) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={key}
              className={`a1-owl-img${key === active ? " active" : ""}`}
              src={POSE_SRC[key]}
              alt=""
              draggable={false}
            />
          ))}
        </span>
      </span>
      <span className={`a1-owl-shadow shadow-${pose}`} />
    </span>
  );
}
