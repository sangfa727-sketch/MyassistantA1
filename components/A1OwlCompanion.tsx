"use client";

// A1's second character: the baby owl accountant. The artwork is the
// exact generated character (fur, colors, details identical to the
// approved concept), cut out with transparency and brought to life
// with pose changes + gentle motion — greeting wave, listening tilt,
// writing while thinking, celebrate when the answer arrives, dozing
// off when idle, and a hands-behind-back stroll.
import { useEffect, useRef, useState } from "react";
import { OWL_BLINK, OWL_CELEBRATE, OWL_DOZE, OWL_IDLE, OWL_WAVE, OWL_WAVE2, OWL_WAVE3, OWL_WALKRIGHT, OWL_WALKLEFT, OWL_WRITING } from "./owl-poses";

export type OwlState = "idle" | "listening" | "thinking" | "speaking";
type Pose = "idle" | "wave" | "writing" | "celebrate" | "doze" | "stroll";

const POSE_SRC: Record<Exclude<Pose, "stroll"> | "blink" | "wave2" | "wave3" | "walkright" | "walkleft", string> = {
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
  const [blinking, setBlinking] = useState(false);
  const [waveFrame, setWaveFrame] = useState(0);
  useEffect(() => {
    let t: number;
    const loop = () => {
      t = window.setTimeout(() => {
        setBlinking(true);
        window.setTimeout(() => setBlinking(false), 150);
        loop();
      }, 2400 + Math.random() * 2800);
    };
    loop();
    return () => window.clearTimeout(t);
  }, []);
  useEffect(() => {
    if (pose !== "wave") return;
    const id = window.setInterval(() => setWaveFrame((f) => (f + 1) % 4), 300);
    return () => window.clearInterval(id);
  }, [pose]);
  const waveFrames = ["wave", "wave2", "wave", "wave3"] as const;
  const active =
    pose === "wave" ? waveFrames[waveFrame]
    : pose === "stroll" ? (facing === 1 ? "walkright" : "walkleft")
    : pose === "idle" && blinking ? "blink"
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
