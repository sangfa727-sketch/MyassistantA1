"use client";

import { useEffect, useRef, type MutableRefObject } from "react";
// Three.js ships JavaScript runtime modules; the project keeps a lightweight local shim for this client-only renderer.
// @ts-ignore TS7016: runtime package is intentionally consumed without the full optional type bundle.
import * as THREE from "three";
// @ts-ignore TS7016: addon is a runtime geometry module.
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

type RobotState = "idle" | "thinking" | "listening" | "speaking";

type Props = {
  state: RobotState;
  bodyYaw: number;
  bodyPitch: number;
  headYaw: number;
  headPitch: number;
};

function roundedBox(width: number, height: number, depth: number, radius: number, smoothness = 5) {
  return new RoundedBoxGeometry(width, height, depth, smoothness, radius);
}

export default function A1Robot3D({ state, bodyYaw, bodyPitch, headYaw, headPitch }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<any>(null);
  const headRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftElbowRef = useRef<THREE.Group>(null);
  const rightElbowRef = useRef<THREE.Group>(null);
  const leftWristRef = useRef<THREE.Group>(null);
  const rightWristRef = useRef<THREE.Group>(null);
  const leftFingersRef = useRef<any[]>([]);
  const rightFingersRef = useRef<any[]>([]);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const eyeLRef = useRef<any>(null);
  const eyeRRef = useRef<any>(null);
  const mouthRef = useRef<any>(null);
  const stateRef = useRef(state);
  const headYawRef = useRef(headYaw);
  const headPitchRef = useRef(headPitch);
  const hoverRef = useRef(false);
  const draggingRef = useRef(false);
  const pointerLookRef = useRef({ x: 0, y: 0 });
  const pointerLookSmoothRef = useRef({ x: 0, y: 0 });
  stateRef.current = state;
  headYawRef.current = headYaw;
  headPitchRef.current = headPitch;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 100);
    camera.position.set(0, 0.62, 4.9);
    camera.lookAt(0, 0.28, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    // Render above CSS resolution so browser compositing has real pixels to work with.
    // The canvas is never CSS-scaled; this is deliberate supersampling for crisp edges.
    const getPixelRatio = () => Math.min(Math.max(window.devicePixelRatio || 1, 1), 4);
    renderer.setPixelRatio(getPixelRatio());
    renderer.setClearColor(0x000000, 0);
    renderer.setSize(220, 260, false);
    renderer.shadowMap.enabled = true;
    // Hard shadow filtering avoids extra softness around the mascot silhouette.\n    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    host.appendChild(renderer.domElement);

    const hemi = new THREE.HemisphereLight(0x9fc9ff, 0x07101f, 2.2);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 3.1);
    key.position.set(-3.5, 4.5, 5.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    scene.add(key);

    const root = new THREE.Group();
    root.position.y = -0.18;
    root.rotation.y = THREE.MathUtils.degToRad(-8);
    scene.add(root);

    const body = new THREE.Group();
    bodyRef.current = body;
    body.position.y = 0;
    root.add(body);

    const torsoMat = new THREE.MeshStandardMaterial({ color: 0x9aa4ad, metalness: 0.86, roughness: 0.26, transparent: false, opacity: 1, depthTest: true, depthWrite: true, side: THREE.FrontSide });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xd7dde2, metalness: 0.82, roughness: 0.2, transparent: false, opacity: 1, depthTest: true, depthWrite: true, side: THREE.FrontSide });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x20262b, metalness: 0.9, roughness: 0.18, transparent: false, opacity: 1, depthTest: true, depthWrite: true, side: THREE.FrontSide });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe9f7ff, metalness: 0.15, roughness: 0.18, transparent: false, opacity: 1, depthTest: true, depthWrite: true, side: THREE.FrontSide });
    const cyanMat = new THREE.MeshStandardMaterial({ color: 0xc9f5ff, emissive: 0x54d9ff, emissiveIntensity: 1.8, metalness: 0.25, roughness: 0.12, transparent: false, opacity: 1, depthTest: true, depthWrite: true, side: THREE.FrontSide });
    const pinkMat = new THREE.MeshStandardMaterial({ color: 0xff8fcf, emissive: 0xff3f9f, emissiveIntensity: 1.2, metalness: 0.1, roughness: 0.25, transparent: false, opacity: 1, depthTest: true, depthWrite: true, side: THREE.FrontSide });

    // Face decals must ignore depth so they never sink into the curved
    // visor — but they MUST use their own materials. The old code set
    // depthTest=false on the SHARED cyan/white/pink mats, which also
    // disabled depth testing for the rear glowing cores, the chest core,
    // the arm/leg rings and the antenna tip, so back-side hardware shone
    // straight through the opaque torso and head. These clones confine
    // the see-through behaviour to the decals themselves.
    const eyeMat = cyanMat.clone();
    eyeMat.depthTest = false;
    const cheekMat = pinkMat.clone();
    cheekMat.depthTest = false;
    const mouthMat = whiteMat.clone();
    mouthMat.depthTest = false;

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.72, 0.72, 10, 32), torsoMat);
    torso.scale.set(0.98, 1.02, 0.96);
    torso.position.y = 0.02;
    torso.castShadow = true;
    torso.receiveShadow = true;
    body.add(torso);

    // Depth-only shell prepass: same closed torso geometry, rendered slightly
    // farther than the visible shell so it occludes internal/rear hardware
    // without changing any visible geometry. Polygon offset avoids coplanar
    // z-fighting that caused the previous depth-prepass shimmer.
    const torsoDepthPrepass = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.72, 0.72, 10, 32),
      new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthTest: true,
        depthWrite: true,
        transparent: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      })
    );
    torsoDepthPrepass.scale.copy(torso.scale);
    torsoDepthPrepass.position.copy(torso.position);
    torsoDepthPrepass.renderOrder = -10;
    body.add(torsoDepthPrepass);

    // Rear hardware is a real modeled back assembly. Keep it in its own group
    // so it can be visibility-gated by the camera-facing side instead of ever
    // appearing through the opaque front shell at grazing angles.
    const rearBody = new THREE.Group();
    body.add(rearBody);

    const backPanel = new THREE.Mesh(roundedBox(0.70, 0.68, 0.10, 0.13), darkMat);
    backPanel.position.set(0, 0.08, -0.57);
    backPanel.castShadow = true;
    rearBody.add(backPanel);

    const backCore = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.07, 24), cyanMat);
    backCore.rotation.x = Math.PI / 2;
    backCore.position.set(0, 0.08, -0.65);
    rearBody.add(backCore);

    const spine = new THREE.Mesh(roundedBox(0.12, 0.44, 0.07, 0.035), trimMat);
    spine.position.set(0, -0.27, -0.64);
    rearBody.add(spine);

    const chest = new THREE.Mesh(roundedBox(0.72, 0.7, 0.08, 0.14), darkMat);
    chest.position.set(0, 0.1, 0.47);
    body.add(chest);

    const core = new THREE.Mesh(new THREE.SphereGeometry(0.22, 32, 20), cyanMat);
    core.position.set(0, 0.08, 0.54);
    body.add(core);

    const badge = new THREE.Mesh(roundedBox(0.4, 0.22, 0.055, 0.08), whiteMat);
    badge.position.set(0, -0.47, 0.49);
    body.add(badge);

    const shoulderGeo = new THREE.SphereGeometry(0.24, 24, 16);
    const upperArmGeo = new THREE.CapsuleGeometry(0.13, 0.36, 8, 16);
    const forearmGeo = new THREE.CapsuleGeometry(0.12, 0.34, 8, 16);
    const elbowGeo = new THREE.SphereGeometry(0.15, 20, 14);

    function addArm(side: number, ref: MutableRefObject<any>) {
      const g = new THREE.Group();
      ref.current = g;
      // Keep the shoulder mount slightly outside the torso shell. This gives
      // the arm a real clearance envelope so rotations cannot visually sink
      // the forearm/hand into the chest.
      g.position.set(side * 0.96, 0.35, 0.16);
      body.add(g);

      const shoulder = new THREE.Mesh(shoulderGeo, trimMat);
      shoulder.castShadow = true;
      g.add(shoulder);

      // Compact servo housing: a rounded side shell with a real circular motor
      // face/axle, rather than a block crossing the arm at an unnatural angle.
      const shoulderHousing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.22, 0.16, 40),
        darkMat
      );
      shoulderHousing.rotation.z = Math.PI / 2;
      shoulderHousing.position.set(0, -0.02, 0.03);
      shoulderHousing.castShadow = true;
      g.add(shoulderHousing);

      const shoulderCap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.16, 0.045, 40),
        trimMat
      );
      shoulderCap.rotation.z = Math.PI / 2;
      shoulderCap.position.set(side * 0.125, -0.02, 0.03);
      g.add(shoulderCap);

      const shoulderAxle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.052, 0.052, 0.05, 28),
        cyanMat
      );
      shoulderAxle.rotation.z = Math.PI / 2;
      shoulderAxle.position.set(side * 0.155, -0.02, 0.03);
      g.add(shoulderAxle);

      // Real two-segment arm: the elbow is an actual joint, so A1 can
      // lift the hand above shoulder height instead of only swinging one
      // rigid capsule from the shoulder.
      const upper = new THREE.Mesh(upperArmGeo, torsoMat);
      upper.position.set(0, -0.24, 0.02);
      upper.castShadow = true;
      g.add(upper);

      const elbow = new THREE.Group();
      elbow.position.y = -0.49;
      if (side < 0) leftElbowRef.current = elbow;
      else rightElbowRef.current = elbow;
      g.add(elbow);

      // The elbow is a compact circular servo pod. The dark housing is the
      // motor body, the blue ring is its visible side cap, and the cyan axle
      // gives the joint a believable mechanical center.
      const elbowHousing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.16, 0.22, 32),
        darkMat
      );
      elbowHousing.rotation.z = Math.PI / 2;
      elbowHousing.castShadow = true;
      elbow.add(elbowHousing);

      const elbowCap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.115, 0.115, 0.035, 32),
        trimMat
      );
      elbowCap.rotation.z = Math.PI / 2;
      elbowCap.position.x = side * 0.125;
      elbow.add(elbowCap);

      const elbowAxle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.038, 0.038, 0.045, 24),
        cyanMat
      );
      elbowAxle.rotation.z = Math.PI / 2;
      elbowAxle.position.x = side * 0.155;
      elbow.add(elbowAxle);

      const elbowJoint = new THREE.Mesh(elbowGeo, trimMat);
      elbowJoint.scale.set(0.92, 0.92, 0.92);
      elbow.add(elbowJoint);

      const forearm = new THREE.Mesh(forearmGeo, torsoMat);
      // Neutral arm points down. A 180° elbow rotation folds the forearm
      // upward through a natural hinge, while this small outward offset keeps
      // the forearm from disappearing inside the torso during interaction.
      forearm.position.set(0, -0.22, 0.075);
      forearm.castShadow = true;
      elbow.add(forearm);

      const wrist = new THREE.Group();
      wrist.position.set(0, -0.52, 0.13);
      if (side < 0) leftWristRef.current = wrist;
      else rightWristRef.current = wrist;
      elbow.add(wrist);

      const wristRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.105, 0.022, 10, 24),
        trimMat
      );
      wristRing.rotation.x = Math.PI / 2;
      wrist.add(wristRing);

      // Cute articulated hand: a small palm plus four rounded fingers and a
      // thumb. Fingers are separate children so the hand reads as a mascot
      // hand rather than a featureless ball.
      const palm = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 24, 18),
        whiteMat
      );
      palm.position.set(0, -0.13, 0.01);
      palm.scale.set(1.05, 0.78, 0.78);
      palm.castShadow = true;
      wrist.add(palm);

      // Natural hand anatomy, mirrored per side: with palms facing
      // forward the thumb sits on the INNER side (toward the body
      // midline), then index -> middle (longest) -> ring -> pinky
      // (shortest). The old build put both thumbs on the outside,
      // which read as two swapped hands.
      const fingerGeo = new THREE.CapsuleGeometry(0.045, 0.105, 6, 12);
      const fingerX = [-0.105, -0.035, 0.035, 0.105];
      // Length/width by rank from the thumb side: index, middle, ring, pinky.
      const fingerRank = [
        { len: 0.94, wid: 0.92 },
        { len: 1.08, wid: 0.95 },
        { len: 1.0, wid: 0.92 },
        { len: 0.78, wid: 0.82 },
      ];
      const fingers: any[] = [];
      fingerX.forEach((x, index) => {
        // side<0 is the robot's left hand: its thumb side is +x, so the
        // rank order flips. side>0 (right hand): thumb side is -x.
        const rank = side < 0 ? 3 - index : index;
        const { len, wid } = fingerRank[rank];
        const finger = new THREE.Mesh(fingerGeo, whiteMat);
        // Anchor at the knuckle line so longer fingers reach farther
        // instead of growing into the palm.
        finger.position.set(x, -0.235 - 0.045 * len, 0.025);
        finger.rotation.z = (index - 1.5) * 0.05;
        finger.scale.set(wid, len, wid);
        finger.castShadow = true;
        wrist.add(finger);
        fingers.push(finger);
      });
      if (side < 0) leftFingersRef.current = fingers;
      else rightFingersRef.current = fingers;

      // Thumb: shorter and thicker than the fingers, rooted low on the
      // inner palm and angled inward-forward like a real thumb.
      const thumb = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.055, 0.085, 6, 12),
        whiteMat
      );
      thumb.position.set(-side * 0.145, -0.175, 0.055);
      thumb.rotation.z = side * 0.62;
      thumb.rotation.x = -0.22;
      thumb.castShadow = true;
      wrist.add(thumb);
    }
    addArm(-1, leftArmRef);
    addArm(1, rightArmRef);


    // --- Holographic computer -------------------------------------------
    // Appears only while A1 is working (state "thinking": the user asked
    // for something and A1 is producing the answer). Translucent cyan
    // screen + keyboard deck floating in front of the belly; A1 leans in
    // and types on it. Fades/scales in and out so it never pops.
    const holo = new THREE.Group();
    holo.position.set(0, -0.52, 1.02);
    holo.visible = false;
    body.add(holo);
    const holoMats: { mat: any; base: number }[] = [];
    const holoMat = (color: number, base: number) => {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      holoMats.push({ mat, base });
      return mat;
    };
    // Screen panel + frame edges
    const screen = new THREE.Mesh(
      roundedBox(1.08, 0.64, 0.02, 0.05),
      holoMat(0x2fb9ff, 0.16)
    );
    screen.position.set(0, 0.42, -0.1);
    screen.rotation.x = -0.16;
    holo.add(screen);
    const screenFrame = new THREE.Mesh(
      roundedBox(1.14, 0.7, 0.012, 0.06),
      holoMat(0x7fe3ff, 0.18)
    );
    screenFrame.position.set(0, 0.42, -0.115);
    screenFrame.rotation.x = -0.16;
    screenFrame.scale.set(1, 1, 1);
    holo.add(screenFrame);
    // Code lines on the screen
    const codeLines: any[] = [];
    const lineWidths = [0.62, 0.84, 0.5, 0.74, 0.4];
    lineWidths.forEach((w, i) => {
      const line = new THREE.Mesh(
        roundedBox(w, 0.035, 0.01, 0.015),
        holoMat(i % 2 ? 0x9ff3ff : 0x54d9ff, 0.75)
      );
      line.position.set(-0.44 + w / 2, 0.62 - i * 0.11, -0.075 + i * 0.004);
      line.rotation.x = -0.16;
      holo.add(line);
      codeLines.push(line);
    });
    // Moving scan bar
    const scanBar = new THREE.Mesh(
      roundedBox(1.0, 0.02, 0.01, 0.008),
      holoMat(0xd8fbff, 0.9)
    );
    scanBar.rotation.x = -0.16;
    holo.add(scanBar);
    // Keyboard deck
    const deck = new THREE.Mesh(
      roundedBox(1.16, 0.035, 0.46, 0.03),
      holoMat(0x2fb9ff, 0.2)
    );
    deck.rotation.x = 0.32;
    holo.add(deck);
    const holoKeys: any[] = [];
    const keyGeo = roundedBox(0.085, 0.018, 0.07, 0.012);
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 9; col++) {
        const key = new THREE.Mesh(keyGeo, holoMat(0x8feaff, 0.55));
        key.position.set(-0.46 + col * 0.115, 0.035 - row * 0.012, -0.13 + row * 0.115);
        key.rotation.x = 0.32;
        key.userData.baseY = key.position.y;
        holo.add(key);
        holoKeys.push(key);
      }
    }
    // Space bar
    const spaceBar = new THREE.Mesh(
      roundedBox(0.42, 0.018, 0.07, 0.012),
      holoMat(0x8feaff, 0.55)
    );
    spaceBar.position.set(0, -0.005, 0.215);
    spaceBar.rotation.x = 0.32;
    spaceBar.userData.baseY = spaceBar.position.y;
    holo.add(spaceBar);
    holoKeys.push(spaceBar);
    let holoProgress = 0;

    const hip = new THREE.Mesh(new THREE.SphereGeometry(0.58, 28, 20), darkMat);
    hip.scale.set(1.0, 0.48, 0.72);
    hip.position.y = -0.78;
    body.add(hip);

    const legGeo = new THREE.CapsuleGeometry(0.16, 0.58, 8, 16);
    const footGeo = roundedBox(0.42, 0.22, 0.7, 0.09);

    function addLeg(side: number, ref: React.MutableRefObject<THREE.Group | null>) {
      const g = new THREE.Group();
      ref.current = g;
      g.position.set(side * 0.34, -1.15, 0);
      body.add(g);
      const leg = new THREE.Mesh(legGeo, torsoMat);
      leg.position.y = -0.25;
      leg.castShadow = true;
      g.add(leg);
      // Chubby child-shoe silhouette: rounded toe, padded upper and a
      // slightly wider soft sole keep the mascot proportions cute and grounded.
      const shoe = new THREE.Mesh(
        new THREE.SphereGeometry(0.38, 28, 20),
        darkMat
      );
      shoe.scale.set(0.78, 0.46, 1.12);
      shoe.position.set(0, -0.66, 0.18);
      shoe.castShadow = true;
      g.add(shoe);

      const shoeToe = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 24, 18),
        trimMat
      );
      shoeToe.scale.set(0.92, 0.42, 0.82);
      shoeToe.position.set(0, -0.65, 0.39);
      shoeToe.castShadow = true;
      g.add(shoeToe);

      const sole = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 24, 16),
        darkMat
      );
      sole.scale.set(0.86, 0.14, 1.02);
      sole.position.set(0, -0.82, 0.2);
      g.add(sole);

      const shoeAccent = new THREE.Mesh(
        new THREE.TorusGeometry(0.22, 0.025, 8, 24),
        cyanMat
      );
      shoeAccent.rotation.x = Math.PI / 2;
      shoeAccent.scale.set(0.8, 1, 1.15);
      shoeAccent.position.set(0, -0.69, 0.42);
      g.add(shoeAccent);
    }
    addLeg(-1, leftLegRef);
    addLeg(1, rightLegRef);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.27, 0.26, 24), darkMat);
    neck.position.y = 0.8;
    body.add(neck);

    const head = new THREE.Group();
    headRef.current = head;
    head.position.set(0, 1.3, 0.03);
    body.add(head);

    const headShell = new THREE.Mesh(new THREE.SphereGeometry(0.92, 40, 28), torsoMat);
    headShell.scale.set(1.0, 0.94, 0.82);
    headShell.castShadow = true;
    head.add(headShell);

    // Matching head depth prepass. The positive polygon offset places the
    // invisible depth surface just behind the visible shell, preventing
    // internal rear hardware from winning the depth test while avoiding
    // coplanar depth shimmer.
    const headDepthPrepass = new THREE.Mesh(
      new THREE.SphereGeometry(0.92, 40, 28),
      new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthTest: true,
        depthWrite: true,
        transparent: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      })
    );
    headDepthPrepass.scale.copy(headShell.scale);
    headDepthPrepass.position.copy(headShell.position);
    headDepthPrepass.renderOrder = -10;
    head.add(headDepthPrepass);

    // Premium rear head design: keep all rear hardware together so it can
    // never be drawn through the front half of the opaque head shell.
    const rearHead = new THREE.Group();
    head.add(rearHead);

    const rearHeadCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.68, 36, 24),
      darkMat
    );
    rearHeadCap.scale.set(1.0, 0.76, 0.22);
    rearHeadCap.position.set(0, 0.02, -0.64);
    rearHeadCap.castShadow = true;
    rearHead.add(rearHeadCap);

    const rearTrim = new THREE.Mesh(
      new THREE.TorusGeometry(0.28, 0.035, 10, 36),
      trimMat
    );
    rearTrim.rotation.x = Math.PI / 2;
    rearTrim.position.set(0, 0.03, -0.865);
    rearTrim.scale.set(1, 0.88, 1);
    rearHead.add(rearTrim);

    const rearHeadCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.105, 20, 14),
      cyanMat
    );
    rearHeadCore.position.set(0, 0.03, -0.91);
    rearHead.add(rearHeadCore);

    const rearVentGeo = roundedBox(0.13, 0.045, 0.035, 0.018);
    [-0.24, 0.24].forEach((x) => {
      const vent = new THREE.Mesh(rearVentGeo, trimMat);
      vent.position.set(x, -0.30, -0.83);
      vent.rotation.z = x < 0 ? -0.18 : 0.18;
      rearHead.add(vent);
    });

    const rearLowerCover = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 24, 16),
      trimMat
    );
    rearLowerCover.scale.set(1.25, 0.34, 0.18);
    rearLowerCover.position.set(0, -0.53, -0.62);
    rearHead.add(rearLowerCover);

    // Deep, curved face visor: keep real thickness so side/back turns reveal volume.
    const facePlate = new THREE.Mesh(new THREE.SphereGeometry(0.67, 40, 28), new THREE.MeshStandardMaterial({ color: 0x090d11, metalness: 0.38, roughness: 0.12, emissive: 0x05080b, emissiveIntensity: 0.35 }));
    facePlate.scale.set(1.0, 0.70, 0.34);
    facePlate.position.set(0, -0.01, 0.61);
    facePlate.castShadow = true;
    head.add(facePlate);

    const faceInner = new THREE.Mesh(new THREE.SphereGeometry(0.51, 32, 22), new THREE.MeshStandardMaterial({ color: 0x111820, metalness: 0.3, roughness: 0.1, emissive: 0x07121a, emissiveIntensity: 0.55 }));
    faceInner.scale.set(1.0, 0.72, 0.26);
    faceInner.position.set(0, -0.01, 0.82);
    head.add(faceInner);

    // All face decals live in one group so the animate loop can hide the
    // whole face when the camera is behind the head. The decals ignore
    // depth, so without this the eyes/cheeks/mouth would draw on top of
    // the skull from the back after a drag rotation.
    const faceGroup = new THREE.Group();
    head.add(faceGroup);

    const eyeGeo = new THREE.CircleGeometry(0.125, 48);
    const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
    // Facial pixels must win the depth test against the curved visor. Without
    // this, small head rotations can make the lower half of a circular eye
    // disappear inside the display shell. eyeMat is a dedicated clone (see
    // above), so this never touches the shared cyan parts.
    eyeL.renderOrder = 20;
    eyeR.renderOrder = 20;
    eyeLRef.current = eyeL;
    eyeRRef.current = eyeR;
    eyeL.position.set(-0.27, 0.04, 0.958);
    eyeR.position.set(0.27, 0.04, 0.958);
    faceGroup.add(eyeL, eyeR);

    // The lower display curves away quickly, so the cheeks are brought inward
    // and placed directly on that surface rather than at the visor edge.
    const cheekGeo = new THREE.CircleGeometry(0.072, 40);
    const cheekL = new THREE.Mesh(cheekGeo, cheekMat);
    const cheekR = new THREE.Mesh(cheekGeo, cheekMat);
    cheekL.renderOrder = 20;
    cheekR.renderOrder = 20;
    cheekL.position.set(-0.34, -0.16, 0.948);
    cheekR.position.set(0.34, -0.16, 0.948);
    faceGroup.add(cheekL, cheekR);

    // Ultra-thin mouth glyph: no raised block and much closer to the display.
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.20, 0.026), mouthMat);
    mouthRef.current = mouth;
    mouth.renderOrder = 21;
    mouth.position.set(0, -0.28, 0.922);
    faceGroup.add(mouth);

    const earGeo = new THREE.SphereGeometry(0.27, 20, 14);
    const earL = new THREE.Mesh(earGeo, trimMat);
    const earR = earL.clone();
    earL.position.set(-0.84, 0.02, 0.02);
    earR.position.set(0.84, 0.02, 0.02);
    earL.scale.set(0.5, 1, 0.7);
    earR.scale.set(0.5, 1, 0.7);
    head.add(earL, earR);

    // Ear-mounted antennae are children of the head, so the entire mast + tip
    // follows the head rotation as one rigid assembly instead of leaving a piece behind.
    const antennaMat = new THREE.MeshStandardMaterial({
      color: 0x5bdcff,
      emissive: 0x0b6fa8,
      emissiveIntensity: 0.75,
      metalness: 0.55,
      roughness: 0.2,
    });
    const antennaMastGeo = new THREE.CylinderGeometry(0.035, 0.055, 0.42, 18);
    const antennaTipGeo = new THREE.SphereGeometry(0.105, 24, 16);

    function addEarAntenna(side: number) {
      const assembly = new THREE.Group();
      assembly.position.set(side * 0.82, 0.12, 0.02);
      assembly.rotation.z = side * -0.24;
      head.add(assembly);

      const base = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), trimMat);
      base.position.y = 0.02;
      base.castShadow = true;
      assembly.add(base);

      const mast = new THREE.Mesh(antennaMastGeo, antennaMat);
      mast.position.y = 0.23;
      mast.castShadow = true;
      assembly.add(mast);

      const tip = new THREE.Mesh(antennaTipGeo, cyanMat);
      tip.position.y = 0.45;
      tip.castShadow = true;
      assembly.add(tip);
    }

    addEarAntenna(-1);
    addEarAntenna(1);

    let animationId = 0;
    const clock = new THREE.Clock();
    let last = 0;
    let hoverUntil = 0;

    const onHover = (event: Event) => {
      const detail = (event as CustomEvent<{ clientX: number; clientY: number }>).detail;
      if (detail) {
        const rect = host.getBoundingClientRect();
        pointerLookRef.current.x = THREE.MathUtils.clamp((detail.clientX - rect.left) / Math.max(1, rect.width) * 2 - 1, -1, 1);
        pointerLookRef.current.y = THREE.MathUtils.clamp((detail.clientY - rect.top) / Math.max(1, rect.height) * 2 - 1, -1, 1);
      }
      hoverRef.current = true;
      hoverUntil = clock.getElapsedTime() + 1.9;
    };
    const onLeave = () => {
      pointerLookRef.current.x = 0;
      pointerLookRef.current.y = 0;
      hoverRef.current = false;
      hoverUntil = clock.getElapsedTime() + 0.35;
    };
    const updatePointerLook = (clientX: number, clientY: number) => {
      const rect = host.getBoundingClientRect();
      pointerLookRef.current.x = THREE.MathUtils.clamp((clientX - rect.left) / Math.max(1, rect.width) * 2 - 1, -1, 1);
      pointerLookRef.current.y = THREE.MathUtils.clamp((clientY - rect.top) / Math.max(1, rect.height) * 2 - 1, -1, 1);
    };

    const onPointerMove = (event: Event) => {
      const detail = (event as CustomEvent<{ clientX: number; clientY: number }>).detail;
      if (!detail) return;
      updatePointerLook(detail.clientX, detail.clientY);
    };

    // Track the pointer around the mascot, not only when the pointer is
    // physically over the launcher button. This gives A1 a natural
    // "I noticed you" radius while leaving the mic/settings controls usable.
    const onWindowPointerMove = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".robot-mic, .widget-picker, .widget-settings")) return;
      const rect = host.getBoundingClientRect();
      const padX = Math.max(12, rect.width * 0.035);
      const padY = Math.max(12, rect.height * 0.035);
      const inside =
        event.clientX >= rect.left - padX &&
        event.clientX <= rect.right + padX &&
        event.clientY >= rect.top - padY &&
        event.clientY <= rect.bottom + padY;

      if (!inside) {
        if (hoverRef.current) {
          pointerLookRef.current.x = 0;
          pointerLookRef.current.y = 0;
          hoverRef.current = false;
          hoverUntil = clock.getElapsedTime() + 0.25;
        }
        return;
      }

      updatePointerLook(event.clientX, event.clientY);
      if (!hoverRef.current) {
        }
      hoverRef.current = true;
      hoverUntil = clock.getElapsedTime() + 1.9;
    };
    const onDragStart = () => {
      draggingRef.current = true;
      hoverRef.current = true;
      hoverUntil = clock.getElapsedTime() + 10;
    };
    const onDragEnd = () => {
      draggingRef.current = false;
      pointerLookRef.current.x = 0;
      pointerLookRef.current.y = 0;
      hoverRef.current = false;
      hoverUntil = clock.getElapsedTime() + 0.42;
    };
    host.addEventListener("a1:hover", onHover);
    host.addEventListener("a1:leave", onLeave);
    host.addEventListener("a1:pointermove", onPointerMove);
    host.addEventListener("a1:dragstart", onDragStart);
    host.addEventListener("a1:dragend", onDragEnd);
    window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
    let nextBlinkAt = 2.5;
    let blinkUntil = 0;

    // --- Personality ---------------------------------------------------
    // A1 is a companion, not a statue: it greets with a wave when it
    // appears, then cycles small idle behaviors (curious tilt, happy
    // wiggle, stretch, sleepy nod, polite nod) at irregular intervals,
    // and reacts happily to a press-and-hold poke. Working (thinking)
    // keeps the holographic typing pose; behaviors only own idle.
    type Behavior = "wave" | "curious" | "happy" | "stretch" | "sleepy" | "nod" | "stroll" | "doze";
    const BEHAVIORS: Behavior[] = ["curious", "happy", "stretch", "sleepy", "nod", "wave", "stroll", "doze"];
    // Time-of-day mood: mornings are bright and stretchy, late nights
    // are slow and sleepy. Weights bias the idle behavior choice.
    const hour = new Date().getHours();
    const mood = hour >= 5 && hour < 10 ? "morning" : hour >= 21 || hour < 5 ? "night" : "day";
    let celebrateUntil = 0;
    let prevState = stateRef.current;
    let behavior: Behavior = "wave"; // greeting wave on appear
    let behaviorStart = 0.5;
    let behaviorDur = 2.2;
    let nextBehaviorAt = 7;
    const onPoke = () => {
      behavior = "happy";
      behaviorStart = clock.getElapsedTime();
      behaviorDur = 1.8;
      nextBehaviorAt = behaviorStart + behaviorDur + 5 + Math.random() * 4;
    };
    host.addEventListener("a1:poke", onPoke);

    const resize = () => {
      const width = Math.max(160, host.clientWidth || 220);
      const height = Math.max(190, host.clientHeight || 260);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(getPixelRatio());
      renderer.setSize(width, height, false);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    const animate = () => {
      const elapsed = clock.getElapsedTime();
      const dt = Math.min(0.04, elapsed - last || 0.016);
      last = elapsed;
      const s = stateRef.current;

      // Grounded companion loop: A1 stays planted on its feet.
      // No breathing bob and no whole-body vertical movement. Instead it
      // shows small character actions: looking around, blinking, typing,
      // and settling. Greeting-wave animation is intentionally removed.
      const cycle = elapsed % 16;
      const focusPhase = cycle > 3 && cycle < 5.5;
      const settlePhase = cycle >= 13.5;
      const dragPhase = draggingRef.current;

      root.position.y = -0.18;
      body.position.y = 0;
      body.rotation.z = 0;

      if (s === "idle") {
        const attention = focusPhase ? 1 : settlePhase ? 0.4 : 0.15;
        const pointerTarget = pointerLookRef.current;
        const pointerSmooth = pointerLookSmoothRef.current;
        const pointerEase = 1 - Math.exp(-dt * 8.5);
        pointerSmooth.x += (pointerTarget.x - pointerSmooth.x) * pointerEase;
        pointerSmooth.y += (pointerTarget.y - pointerSmooth.y) * pointerEase;
        const pointerX = pointerSmooth.x;
        const pointerY = pointerSmooth.y;
        const pointerWeight = dragPhase ? 1 : 0.35;
        const pointerLookYaw = THREE.MathUtils.degToRad(pointerX * 16) * pointerWeight;
        const pointerLookPitch = THREE.MathUtils.degToRad(pointerY * 14) * pointerWeight;
        const look = Math.sin(elapsed * 0.82) * 0.06 * attention + pointerLookYaw;
        const lookTilt = Math.sin(elapsed * 0.67) * 0.012 * attention;

        // Head stays at a fixed height; only tiny natural turns/tilts remain.
        head.position.y = 1.3;
        head.position.z = 0.03;
        head.rotation.x = THREE.MathUtils.degToRad(headPitchRef.current) + pointerLookPitch;
        head.rotation.z = lookTilt;
        head.rotation.y = THREE.MathUtils.degToRad(headYawRef.current) + look;
        eyeL.scale.y = eyeR.scale.y = (mood === "night" ? 0.82 : 1.12) - attention * 0.08;

        if (dragPhase) {
          // While the user is physically moving A1, show a curious reaction.
          const reaction = Math.sin(elapsed * 7.5);
          // During a touch/drag the arms remain in a protected outward
          // envelope instead of being allowed to fold through the torso.
          leftArmRef.current?.rotation.set(-0.08, -0.06, 0.12 + reaction * 0.035);
          rightArmRef.current?.rotation.set(-0.08, 0.06, -0.12 - reaction * 0.035);
          leftWristRef.current?.rotation.set(0, 0, -0.10);
          rightWristRef.current?.rotation.set(0, 0, 0.10);
          head.rotation.x = THREE.MathUtils.degToRad(headPitchRef.current) + Math.sin(elapsed * 3.8) * 0.025;
          head.rotation.z = Math.sin(elapsed * 4.2) * 0.045;
          head.position.y = 1.3;
        } else {
          const relax = Math.sin(elapsed * 1.5) * 0.025;
          leftArmRef.current?.rotation.set(0, 0, -relax);
          rightArmRef.current?.rotation.set(0, 0, relax);
          leftElbowRef.current?.rotation.set(0, 0, 0);
          rightElbowRef.current?.rotation.set(0, 0, 0);
          leftWristRef.current?.rotation.set(0, 0, 0);
          rightWristRef.current?.rotation.set(0, 0, 0);
          mouth.scale.x = 1;
          cheekMat.emissiveIntensity = 1.2;

          // Schedule the next idle behavior.
          if (elapsed >= nextBehaviorAt) {
            const pool = BEHAVIORS.filter((b) => b !== behavior).flatMap((b) => {
              let weight = 1;
              if (mood === "morning" && (b === "stretch" || b === "wave" || b === "happy")) weight = 3;
              if (mood === "night" && (b === "sleepy" || b === "nod" || b === "doze")) weight = 3;
              if (mood === "morning" && b === "doze") weight = 0;
              if (mood === "night" && (b === "happy" || b === "stretch")) weight = 0;
              return Array(weight).fill(b);
            });
            behavior = pool[Math.floor(Math.random() * pool.length)];
            behaviorStart = elapsed;
            behaviorDur = behavior === "stroll" ? 6.5 : behavior === "doze" ? 4.6 : 1.8 + Math.random() * 0.8;
            nextBehaviorAt =
              elapsed + behaviorDur + (mood === "night" ? 7 : 4.5) + Math.random() * 4.5;
          }
          const bp = (elapsed - behaviorStart) / behaviorDur;
          if (bp >= 0 && bp <= 1) {
            const e = Math.sin(bp * Math.PI); // smooth in/out envelope
            const L = leftArmRef.current, R = rightArmRef.current;
            const LE = leftElbowRef.current, RE = rightElbowRef.current;
            const LW = leftWristRef.current, RW = rightWristRef.current;
            if (behavior === "wave") {
              // Right arm up, wrist waving, head tilted, happy eyes.
              if (R) R.rotation.z = -2.45 * e;
              if (RE) RE.rotation.z = -0.25 * e;
              if (RW) RW.rotation.z = Math.sin(elapsed * 9) * 0.55 * e;
              head.rotation.z += 0.07 * e;
              eyeL.scale.y = eyeR.scale.y = 1.12 - 0.28 * e;
              cheekMat.emissiveIntensity = 1.2 + 0.8 * e;
              mouth.scale.x = 1 + 0.15 * e;
            } else if (behavior === "curious") {
              head.rotation.z += 0.24 * e;
              head.rotation.y += 0.3 * e;
              if (L) L.rotation.z = 0.55 * e;
              if (LE) LE.rotation.x = -0.9 * e;
              eyeL.scale.y = eyeR.scale.y = 1.12 + 0.18 * e;
            } else if (behavior === "happy") {
              body.rotation.z = Math.sin(elapsed * 10) * 0.045 * e;
              if (L) L.rotation.z = 0.9 * e;
              if (R) R.rotation.z = -0.9 * e;
              if (LW) LW.rotation.z = Math.sin(elapsed * 10) * 0.3 * e;
              if (RW) RW.rotation.z = -Math.sin(elapsed * 10) * 0.3 * e;
              head.rotation.z += Math.sin(elapsed * 10) * 0.06 * e;
              eyeL.scale.y = eyeR.scale.y = 1.12 - 0.35 * e;
              cheekMat.emissiveIntensity = 1.2 + 1.4 * e;
              mouth.scale.x = 1 + 0.22 * e;
            } else if (behavior === "stretch") {
              if (L) L.rotation.z = 2.85 * e;
              if (R) R.rotation.z = -2.85 * e;
              head.rotation.x -= 0.14 * e;
              eyeL.scale.y = eyeR.scale.y = 1.12 - 0.7 * e;
              mouth.scale.x = 1 + 0.2 * e;
            } else if (behavior === "sleepy") {
              head.rotation.x += (0.19 + Math.sin(elapsed * 2.4) * 0.05) * e;
              head.position.y = 1.3 + 0.05 * e;
              head.position.z = 0.03 + 0.06 * e;
              head.rotation.z += 0.1 * e;
              eyeL.scale.y = eyeR.scale.y = 1.12 - 0.88 * e;
              if (L) L.rotation.z = 0.1 * e;
              if (R) R.rotation.z = -0.1 * e;
              cheekMat.emissiveIntensity = 1.2 - 0.5 * e;
            } else if (behavior === "stroll") {
              // Hands clasped behind the back, strolling side to side
              // like a little patrol: center -> right -> center -> left.
              const phase = bp * Math.PI * 2 - Math.PI / 2;
              const walkX = Math.sin(phase) * 0.52;
              const dir = Math.cos(phase); // +1 walking right, -1 left
              const speed = Math.abs(dir);
              root.position.x = walkX * Math.min(1, e * 1.6);
              root.rotation.y =
                THREE.MathUtils.degToRad(-8) + dir * 0.95 * Math.min(1, e * 1.6);
              body.position.y = Math.abs(Math.sin(elapsed * 7)) * 0.035 * speed * e;
              body.rotation.z = Math.sin(elapsed * 7) * 0.03 * speed * e;
              const swing = Math.sin(elapsed * 7) * 0.52 * speed * e;
              if (leftLegRef.current) leftLegRef.current.rotation.x = swing;
              if (rightLegRef.current) rightLegRef.current.rotation.x = -swing;
              // Arms behind the back, hands meeting at the small of it.
              if (L) { L.rotation.x = 0.62 * e; L.rotation.z = 0.5 * e; }
              if (R) { R.rotation.x = 0.62 * e; R.rotation.z = -0.5 * e; }
              if (LE) { LE.rotation.x = 0.85 * e; LE.rotation.z = 0.45 * e; }
              if (RE) { RE.rotation.x = 0.85 * e; RE.rotation.z = -0.45 * e; }
              head.rotation.x += 0.08 * e;
              head.rotation.y += Math.sin(elapsed * 0.9) * 0.18 * e;
              eyeL.scale.y = eyeR.scale.y = 1.05;
            } else if (behavior === "doze") {
              // Nothing to do, so A1 dozes off: head sinks slowly, eyes
              // close, body sways — then jerks awake with wide eyes and
              // a sheepish look around.
              if (bp < 0.62) {
                const d = bp / 0.62; // sinking in
                const sink = d * d * (3 - 2 * d);
                head.rotation.x += 0.24 * sink;
                head.position.y = 1.3 + 0.06 * sink;
                head.position.z = 0.03 + 0.08 * sink;
                head.rotation.z += 0.1 * sink + Math.sin(elapsed * 1.6) * 0.03 * sink;
                body.rotation.z = Math.sin(elapsed * 1.6) * 0.025 * sink;
                eyeL.scale.y = eyeR.scale.y = 1.12 - 1.0 * sink;
                if (L) L.rotation.z = 0.12 * sink;
                if (R) R.rotation.z = -0.12 * sink;
                cheekMat.emissiveIntensity = 1.2 - 0.6 * sink;
              } else {
                const w = (bp - 0.62) / 0.38; // jerk awake
                const snap = Math.sin(Math.min(1, w * 1.6) * Math.PI);
                head.rotation.x += 0.24 * (1 - Math.min(1, w * 2.2)) - 0.08 * snap;
                head.position.y = 1.3 + 0.06 * (1 - Math.min(1, w * 2.2));
                head.position.z = 0.03 + 0.08 * (1 - Math.min(1, w * 2.2));
                head.rotation.y += Math.sin(w * Math.PI * 2) * 0.35 * (1 - w);
                eyeL.scale.y = eyeR.scale.y = 0.12 + 1.25 * Math.min(1, w * 2.2);
                if (L) L.rotation.z = 0.7 * snap;
                if (R) R.rotation.z = -0.7 * snap;
                cheekMat.emissiveIntensity = 0.6 + 1.2 * snap;
                mouth.scale.x = 1 + 0.3 * snap;
              }
            } else if (behavior === "nod") {
              head.rotation.x += (Math.sin(bp * Math.PI * 4) * 0.5 + 0.5) * 0.17 * e;
              if (L) { L.rotation.x = -0.45 * e; L.rotation.z = 0.35 * e; }
              if (R) { R.rotation.x = -0.45 * e; R.rotation.z = -0.35 * e; }
              eyeL.scale.y = eyeR.scale.y = 1.12 - 0.25 * e;
              mouth.scale.x = 1 + 0.25 * e;
            }
          }
        }
      }

      if (s === "thinking") {
        // Working: lean toward the holographic screen and type.
        head.rotation.x = THREE.MathUtils.degToRad(headPitchRef.current) + 0.2;
        head.rotation.y = Math.sin(elapsed * 1.7) * 0.05;
        head.position.y = 1.3 + Math.sin(elapsed * 2.8) * 0.015;
        eyeL.scale.y = eyeR.scale.y = 0.92 + Math.sin(elapsed * 2.1) * 0.08;
        const tapL = Math.sin(elapsed * 11);
        const tapR = Math.sin(elapsed * 11 + Math.PI);
        const ease = 1 - Math.exp(-dt * 9);
        const pose = (arm: any, elbow: any, wrist: any, side: number, tap: number) => {
          if (!arm || !elbow || !wrist) return;
          arm.rotation.x += (-0.62 + tap * 0.045 - arm.rotation.x) * ease;
          arm.rotation.y += (-side * 0.12 - arm.rotation.y) * ease;
          arm.rotation.z += (-side * 0.4 - arm.rotation.z) * ease;
          elbow.rotation.x += (-0.42 + tap * 0.07 - elbow.rotation.x) * ease;
          wrist.rotation.x += (0.55 + tap * 0.08 - wrist.rotation.x) * ease;
          wrist.rotation.z += (0 - wrist.rotation.z) * ease;
        };
        pose(leftArmRef.current, leftElbowRef.current, leftWristRef.current, -1, tapL);
        pose(rightArmRef.current, rightElbowRef.current, rightWristRef.current, 1, tapR);
        // Individual finger taps, alternating like real typing.
        const tapFingers = (fingers: any[], phase: number) => {
          fingers.forEach((finger, i) => {
            const curl = Math.max(0, Math.sin(elapsed * 11 + phase + i * 1.9)) * 0.6;
            finger.rotation.x += (curl - finger.rotation.x) * Math.min(1, dt * 18);
          });
        };
        tapFingers(leftFingersRef.current, 0);
        tapFingers(rightFingersRef.current, Math.PI);
      } else {
        // Fingers relax back to neutral outside the working pose.
        [...leftFingersRef.current, ...rightFingersRef.current].forEach((finger) => {
          finger.rotation.x += (0 - finger.rotation.x) * Math.min(1, dt * 10);
        });
      }

      // Holographic computer fade/scale + key flicker + scan sweep.
      const holoTarget = s === "thinking" ? 1 : 0;
      holoProgress += (holoTarget - holoProgress) * Math.min(1, dt * 6);
      holo.visible = holoProgress > 0.02;
      if (holo.visible) {
        const hp = holoProgress;
        holo.scale.setScalar(0.82 + 0.18 * hp);
        holo.position.y = -0.52 + Math.sin(elapsed * 2.2) * 0.015;
        holoMats.forEach(({ mat, base }) => {
          mat.opacity = base * hp;
        });
        holoKeys.forEach((key, i) => {
          const lit = Math.max(0, Math.sin(elapsed * 11 + i * 2.39));
          key.material.opacity = (0.35 + lit * 0.6) * hp;
          key.position.y = key.userData.baseY - (lit > 0.92 ? 0.012 : 0);
        });
        scanBar.position.set(0, 0.68 - ((elapsed * 0.35) % 1) * 0.52, -0.07);
        codeLines.forEach((line, i) => {
          line.material.opacity = (0.45 + 0.35 * Math.max(0, Math.sin(elapsed * 3 + i * 1.3))) * hp;
        });
      }
      if (s === "listening") {
        // Attentive: head tilted toward the speaker, hands clasped.
        head.rotation.x = THREE.MathUtils.degToRad(headPitchRef.current) + 0.06;
        head.rotation.z = 0.16 + Math.sin(elapsed * 2.2) * 0.03;
        eyeL.scale.y = eyeR.scale.y = 1.2;
        const ease = 1 - Math.exp(-dt * 8);
        const clasp = (arm: any, side: number) => {
          if (!arm) return;
          arm.rotation.x += (-0.5 - arm.rotation.x) * ease;
          arm.rotation.z += (-side * 0.38 - arm.rotation.z) * ease;
        };
        clasp(leftArmRef.current, -1);
        clasp(rightArmRef.current, 1);
      } else if (s === "speaking") {
        const talk = 0.92 + (Math.sin(elapsed * 10) * 0.5 + 0.5) * 0.28;
        mouth.scale.y = talk;
        mouth.scale.x = 1.15;
        core.scale.setScalar(1);
        // Expressive hand gestures while talking.
        const gesture = Math.sin(elapsed * 3.4);
        const ease = 1 - Math.exp(-dt * 8);
        const talkArm = (arm: any, elbow: any, side: number, phase: number) => {
          if (!arm || !elbow) return;
          arm.rotation.x += (-0.35 + phase * 0.16 - arm.rotation.x) * ease;
          arm.rotation.z += (-side * (0.3 + Math.max(0, phase) * 0.25) - arm.rotation.z) * ease;
          elbow.rotation.x += (-0.3 - Math.max(0, phase) * 0.3 - elbow.rotation.x) * ease;
        };
        talkArm(leftArmRef.current, leftElbowRef.current, -1, gesture);
        talkArm(rightArmRef.current, rightElbowRef.current, 1, -gesture);
        head.rotation.z = Math.sin(elapsed * 3.4) * 0.04;
      } else if (s !== "idle") {
        mouth.scale.y = 1;
        core.scale.setScalar(1);
      } else {
        mouth.scale.y = 1;
        core.scale.setScalar(1);
      }

      // Celebrate when an answer arrives: thinking just finished.
      if (prevState === "thinking" && s !== "thinking") {
        celebrateUntil = elapsed + 1.7;
      }
      prevState = s;
      if (elapsed < celebrateUntil && s !== "thinking") {
        const cp = 1 - (celebrateUntil - elapsed) / 1.7;
        const e = Math.sin(Math.min(1, cp) * Math.PI);
        const L = leftArmRef.current, R = rightArmRef.current;
        if (L) L.rotation.z = 2.5 * e;
        if (R) R.rotation.z = -2.5 * e;
        if (leftWristRef.current) leftWristRef.current.rotation.z = Math.sin(elapsed * 12) * 0.4 * e;
        if (rightWristRef.current) rightWristRef.current.rotation.z = -Math.sin(elapsed * 12) * 0.4 * e;
        body.rotation.z = Math.sin(elapsed * 10) * 0.05 * e;
        body.position.y = Math.abs(Math.sin(elapsed * 10)) * 0.04 * e;
        head.rotation.z = Math.sin(elapsed * 10) * 0.07 * e;
        eyeL.scale.y = eyeR.scale.y = 1.12 - 0.38 * e;
        cheekMat.emissiveIntensity = 1.2 + 1.6 * e;
        mouth.scale.x = 1 + 0.25 * e;
      }

      // Soft autonomous blink. The blink timing is irregular enough to avoid a mechanical loop.
      if (elapsed >= nextBlinkAt) {
        blinkUntil = elapsed + 0.14;
        nextBlinkAt = elapsed + 2.8 + Math.random() * 3.8;
      }
      const blinking = elapsed < blinkUntil;
      const blinkOpen = blinking ? 0.12 : 1;
      eyeL.scale.y *= blinkOpen;
      eyeR.scale.y *= blinkOpen;

      if (s !== "listening") head.rotation.z *= 0.9;
      if (s !== "thinking") head.position.y += (1.3 - head.position.y) * Math.min(1, dt * 10);

      // Only add the tiny idle hand motion when no interaction gesture owns the arms.
      // This prevents the normal idle loop from overwriting the touch/drag reaction.
      if (s === "idle" && !dragPhase) {
        if (leftArmRef.current) leftArmRef.current.rotation.z = Math.sin(elapsed * 1.8) * 0.018;
        if (rightArmRef.current) rightArmRef.current.rotation.z = -Math.sin(elapsed * 1.8) * 0.018;
        if (leftElbowRef.current) leftElbowRef.current.rotation.set(0, 0, 0);
        if (rightElbowRef.current) rightElbowRef.current.rotation.set(0, 0, 0);
        if (leftWristRef.current) leftWristRef.current.rotation.set(0, 0, 0);
        if (rightWristRef.current) rightWristRef.current.rotation.set(0, 0, 0);
      }

      // Outside the stroll, feet stay planted and the robot eases back
      // to center stage facing the user.
      const strolling = s === "idle" && !dragPhase && behavior === "stroll" &&
        elapsed - behaviorStart <= behaviorDur;
      if (!strolling) {
        const back = Math.min(1, dt * 5);
        root.position.x += (0 - root.position.x) * back;
        const baseYaw = THREE.MathUtils.degToRad(-8);
        root.rotation.y += (baseYaw - root.rotation.y) * back;
        if (leftLegRef.current) leftLegRef.current.rotation.x *= 1 - back;
        if (rightLegRef.current) rightLegRef.current.rotation.x *= 1 - back;
      }
      if (leftLegRef.current) leftLegRef.current.rotation.z = 0;
      if (rightLegRef.current) rightLegRef.current.rotation.z = 0;

      // Rear assemblies are valid only from the robot's back half.
      // This is a visibility rule, not a geometry/material change: the opaque
      // shell remains untouched while rear hardware cannot leak through it.
      const cameraWorld = camera.position.clone();
      body.updateWorldMatrix(true, false);
      const bodyCameraLocal = body.worldToLocal(cameraWorld.clone());
      rearBody.visible = bodyCameraLocal.z < -0.12;

      head.updateWorldMatrix(true, false);
      const headCameraLocal = head.worldToLocal(cameraWorld.clone());
      rearHead.visible = headCameraLocal.z < -0.12;
      // Face decals ignore depth, so they are only valid from the front
      // half — hide them with the mirror threshold of the rear rule, or
      // the face would show through the skull from behind.
      faceGroup.visible = headCameraLocal.z >= -0.12;

      renderer.render(scene, camera);
      animationId = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      cancelAnimationFrame(animationId);
      observer.disconnect();
      host.removeEventListener("a1:hover", onHover);
      host.removeEventListener("a1:pointermove", onPointerMove);
      host.removeEventListener("a1:leave", onLeave);
      host.removeEventListener("a1:dragstart", onDragStart);
      host.removeEventListener("a1:dragend", onDragEnd);
      host.removeEventListener("a1:poke", onPoke);
      window.removeEventListener("pointermove", onWindowPointerMove);
      renderer.dispose();
      scene.traverse((object: any) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          if (Array.isArray(object.material)) object.material.forEach((material: any) => material.dispose());
          else object.material.dispose();
        }
      });
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.rotation.y = THREE.MathUtils.degToRad(bodyYaw);
      bodyRef.current.rotation.x = THREE.MathUtils.degToRad(bodyPitch * 0.65);
    }
    if (headRef.current) {
      // Head rotation is local to the body. Every child — ears, face depth,
      // and ear-mounted antenna assembly — therefore moves as one rigid 3D part.
      headRef.current.rotation.y = THREE.MathUtils.degToRad(headYaw);
      headRef.current.rotation.x = THREE.MathUtils.degToRad(headPitch);
    }
  }, [bodyYaw, bodyPitch, headYaw, headPitch]);

  return <div ref={hostRef} className="a1-robot-3d-stage" aria-hidden="true" />;
}
