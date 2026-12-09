import * as THREE from 'three';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { getStageConfig } from '../data/stages';
import { RunSummary } from '../types';
import { TruckKun } from './TruckKun';

export type ClipRenderMode = 'highlight' | 'full';

export interface ReplayFrame {
  t: number;
  stageNumber: number;
  x: number;
  y: number;
  z: number;
  travelYaw: number;
  visualYaw: number;
  pitch: number;
  roll: number;
  slipAngle: number;
  speedMs: number;
  isDrifting: boolean;
  isGutterHook: boolean;
  isFalling: boolean;
  steer: number;
}

export interface ReplayHit {
  t: number;
  stageNumber: number;
  x: number;
  y: number;
  z: number;
  handle: string;
  accentColor: string;
  avatarUrl?: string;
  launchVx: number;
  launchVy: number;
  launchVz: number;
  combo: number;
}

export interface HighlightRankContext {
  rank: number;
  totalPlayers: number;
  playerHandle?: string;
}

export interface RenderedClipResult {
  blob: Blob;
  url: string;
  extension: 'mp4' | 'webm';
  mimeType: string;
}

interface ReplayMootActor {
  hit: ReplayHit;
  root: THREE.Group;
  body: THREE.Group;
  portalGroup: THREE.Group;
  portalRing: THREE.Mesh;
  portalBeam: THREE.Mesh;
}

const CLIP_WIDTH = 1280;
const CLIP_HEIGHT = 720;
const HIGHLIGHT_FPS = 30;
const FULL_FPS = 24;
const ACTION_SECONDS = 3.5;
const OUTRO_SECONDS = 1.9;

export async function renderHighlightClip(opts: {
  mode: ClipRenderMode;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  truck: TruckKun;
  liveMootsGroup: THREE.Group;
  currentStageNumber: number;
  switchReplayStage: (stageNumber: number) => void;
  frames: ReplayFrame[];
  hits: ReplayHit[];
  summary: RunSummary;
  rankCtx: HighlightRankContext | null;
  onProgress?: (pct: number) => void;
}): Promise<RenderedClipResult> {
  const {
    mode,
    renderer,
    scene,
    truck,
    liveMootsGroup,
    currentStageNumber,
    switchReplayStage,
    frames,
    hits,
    summary,
    rankCtx,
    onProgress,
  } = opts;

  if (frames.length < 4) {
    throw new Error('Run too short to render a clip.');
  }

  const fps = mode === 'full' ? FULL_FPS : HIGHLIGHT_FPS;
  const minT = frames[0].t;
  const maxT = frames[frames.length - 1].t;
  const rawDuration = Math.max(0.5, maxT - minT);

  // Choose window + playback speed:
  // - highlight: best 3.5s moot-combo window at 1x
  // - full: entire Stage 1 -> Finish/Fail run (auto 2x speed if > 45s so full 4-stage clears stay snappy for X!)
  let startTime = minT;
  let endTime = maxT;
  let playbackSpeed = 1.0;

  if (mode === 'highlight') {
    const picked = pickBestHighlightWindow(frames, hits, ACTION_SECONDS);
    startTime = picked.startTime;
    endTime = picked.endTime;
  } else {
    playbackSpeed = rawDuration > 45 ? 2.0 : 1.0;
  }

  const windowHits = hits.filter((h) => h.t >= startTime - 0.15 && h.t <= endTime + 0.15);

  const compCanvas = document.createElement('canvas');
  compCanvas.width = CLIP_WIDTH;
  compCanvas.height = CLIP_HEIGHT;
  const ctx = compCanvas.getContext('2d')!;

  const goddessImg = summary.outcome === 'cleared' ? await loadImageSafe('/img/goddess.jpg') : null;

  const prevSize = new THREE.Vector2();
  renderer.getSize(prevSize);
  const prevPixelRatio = renderer.getPixelRatio();
  const prevMootsVisible = liveMootsGroup.visible;
  const savedTruckPos = truck.root.position.clone();
  const savedTruckRot = truck.root.rotation.clone();

  const replayGroup = new THREE.Group();
  const actors = await Promise.all(windowHits.map((h) => buildReplayActor(h)));
  for (const a of actors) {
    replayGroup.add(a.root);
    replayGroup.add(a.portalGroup);
  }
  scene.add(replayGroup);
  liveMootsGroup.visible = false;

  const cam = new THREE.PerspectiveCamera(64, CLIP_WIDTH / CLIP_HEIGHT, 0.25, 1400);
  renderer.setPixelRatio(1);
  renderer.setSize(CLIP_WIDTH, CLIP_HEIGHT, false);

  const actionDurationVideoSec = Math.max(1.2, (endTime - startTime) / playbackSpeed);
  const actionFrames = Math.round(actionDurationVideoSec * fps);
  const outroFrames = Math.round(OUTRO_SECONDS * fps);
  const totalFrames = actionFrames + outroFrames;

  let activeReplayStage = currentStageNumber;

  const drawFrameAt = (frameIdx: number) => {
    const isOutro = frameIdx >= actionFrames;
    const actionFrac = Math.min(1, frameIdx / Math.max(1, actionFrames - 1));
    const outroFrac = isOutro ? (frameIdx - actionFrames) / Math.max(1, outroFrames - 1) : 0;

    const simTime = startTime + actionFrac * (endTime - startTime);
    const f = sampleFrame(frames, simTime);

    // Swap 3D stage track cleanly whenever the replay crosses a stage checkpoint!
    if (f.stageNumber !== activeReplayStage) {
      activeReplayStage = f.stageNumber;
      switchReplayStage(activeReplayStage);
    }

    truck.root.position.set(f.x, f.y, f.z);
    truck.root.rotation.order = 'YXZ';
    truck.root.rotation.set(f.pitch, f.visualYaw, f.roll);
    if (!isOutro) {
      truck.updateVisuals(
        (1 / fps) * playbackSpeed,
        f.speedMs,
        f.steer,
        f.slipAngle,
        false,
        f.isDrifting,
        f.isGutterHook,
        false
      );
    }

    // Update replay moots & anime portals for the active stage
    let recentHitBanner: { handle: string; combo: number; alpha: number } | null = null;
    for (const actor of actors) {
      if (actor.hit.stageNumber !== activeReplayStage) {
        actor.root.visible = false;
        actor.portalGroup.visible = false;
        continue;
      }

      const dtHit = simTime - actor.hit.t;
      if (dtHit < 0) {
        // Show moot standing on the road up to 6s before impact
        actor.root.visible = dtHit > -7.0;
        actor.root.position.set(actor.hit.x, actor.hit.y, actor.hit.z);
        actor.body.rotation.set(0, f.travelYaw + Math.PI, 0);
        actor.body.scale.setScalar(1);
        actor.portalGroup.visible = false;
      } else if (actor.hit.launchVy === 0) {
        // @WagieWeeb cameo: stays flat on the road with NO isekai portal!
        actor.root.visible = true;
        actor.root.position.set(actor.hit.x, actor.hit.y + 0.16, actor.hit.z);
        actor.body.rotation.set(Math.PI / 2, f.travelYaw, 0);
        actor.body.scale.set(1.08, 1.0, 0.25);
        actor.portalGroup.visible = false;
      } else {
        actor.root.visible = dtHit < 1.45;
        actor.root.position.set(
          actor.hit.x + actor.hit.launchVx * dtHit,
          actor.hit.y + actor.hit.launchVy * dtHit - 0.5 * 11.5 * dtHit * dtHit,
          actor.hit.z + actor.hit.launchVz * dtHit
        );
        actor.body.rotation.set(dtHit * 11, dtHit * 14, dtHit * 9);
        const shrink = THREE.MathUtils.clamp(1 - (dtHit - 0.65) / 0.75, 0.05, 1);
        actor.body.scale.setScalar(shrink);

        const pAge = dtHit / 1.25;
        if (pAge < 1) {
          actor.portalGroup.visible = true;
          const expand = 0.55 + Math.sin(Math.min(1, pAge * 2.5) * (Math.PI / 2)) * 1.45;
          actor.portalRing.scale.setScalar(expand);
          actor.portalRing.rotation.z = dtHit * 7.5;
          actor.portalBeam.scale.set(1.2 - pAge * 0.9, 1, 1.2 - pAge * 0.9);
          (actor.portalRing.material as THREE.MeshBasicMaterial).opacity = (1 - pAge) * 0.95;
          (actor.portalBeam.material as THREE.MeshBasicMaterial).opacity = (1 - pAge) * 0.58;
        } else {
          actor.portalGroup.visible = false;
        }

        if (dtHit >= 0 && dtHit < 1.1) {
          recentHitBanner = {
            handle: actor.hit.handle,
            combo: actor.hit.combo,
            alpha: Math.min(1, (1.1 - dtHit) * 2.2),
          };
        }
      }
    }

    // Camera:
    // - highlight: dramatic sweeping Initial D low side-angle orbit
    // - full: crisp readable arcade chase camera so every turn proves legitimacy!
    const orbitOffset = mode === 'highlight' ? -0.34 + actionFrac * 0.68 : 0;
    const camYaw = f.travelYaw + f.slipAngle * 0.28 + orbitOffset;
    const dist = mode === 'highlight' ? 7.6 + Math.sin(actionFrac * Math.PI) * 1.4 : 8.5;
    const height = mode === 'highlight' ? 2.65 + Math.sin(actionFrac * Math.PI) * 0.85 : 3.65;

    cam.position.set(
      f.x - Math.sin(camYaw) * dist,
      f.y + height,
      f.z - Math.cos(camYaw) * dist
    );
    cam.lookAt(
      f.x + Math.sin(f.travelYaw) * 9.5,
      f.y + 1.4,
      f.z + Math.cos(f.travelYaw) * 9.5
    );
    const speedKmh = Math.round(Math.abs(f.speedMs) * 3.6);
    cam.fov = 62 + THREE.MathUtils.clamp((speedKmh - 50) / 110, 0, 1) * 16;
    cam.updateProjectionMatrix();

    renderer.render(scene, cam);
    ctx.drawImage(renderer.domElement, 0, 0, CLIP_WIDTH, CLIP_HEIGHT);

    const stageCfg = getStageConfig(activeReplayStage);
    drawActionOverlay(
      ctx,
      mode,
      simTime,
      playbackSpeed,
      speedKmh,
      f.isDrifting,
      f.isGutterHook,
      `${stageCfg.stageLabel} (${activeReplayStage}/4)`,
      recentHitBanner
    );

    if (isOutro) {
      drawOutroCard(ctx, summary, rankCtx, goddessImg, Math.min(1, outroFrac * 3.2));
    }
  };

  try {
    if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
      const mp4 = await encodeWithWebCodecs(compCanvas, totalFrames, fps, drawFrameAt, onProgress);
      if (mp4) return mp4;
    }

    return await encodeWithMediaRecorder(compCanvas, totalFrames, fps, drawFrameAt, onProgress);
  } finally {
    // Restore live stage & camera state cleanly
    if (activeReplayStage !== currentStageNumber) {
      switchReplayStage(currentStageNumber);
    }
    scene.remove(replayGroup);
    liveMootsGroup.visible = prevMootsVisible;
    truck.root.position.copy(savedTruckPos);
    truck.root.rotation.copy(savedTruckRot);
    renderer.setPixelRatio(prevPixelRatio);
    renderer.setSize(prevSize.x, prevSize.y, false);
  }
}

async function encodeWithWebCodecs(
  canvas: HTMLCanvasElement,
  totalFrames: number,
  fps: number,
  drawFrameAt: (idx: number) => void,
  onProgress?: (pct: number) => void
): Promise<RenderedClipResult | null> {
  const codecCandidates = ['avc1.4d002a', 'avc1.420028', 'avc1.42E01E'];
  let chosenCodec: string | null = null;
  for (const codec of codecCandidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width: CLIP_WIDTH,
        height: CLIP_HEIGHT,
        bitrate: 4_000_000,
        framerate: fps,
      });
      if (support.supported) {
        chosenCodec = codec;
        break;
      }
    } catch {
      // try next
    }
  }
  if (!chosenCodec) return null;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width: CLIP_WIDTH,
      height: CLIP_HEIGHT,
    },
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure({
    codec: chosenCodec,
    width: CLIP_WIDTH,
    height: CLIP_HEIGHT,
    bitrate: 4_000_000,
    framerate: fps,
    avc: { format: 'avc' },
  });

  const frameDurationUs = Math.round(1_000_000 / fps);

  for (let i = 0; i < totalFrames; i++) {
    if (encodeError) throw encodeError;
    drawFrameAt(i);
    const vf = new VideoFrame(canvas, {
      timestamp: i * frameDurationUs,
      duration: frameDurationUs,
    });
    encoder.encode(vf, { keyFrame: i % fps === 0 });
    vf.close();

    // Prevent encoder queue backpressure on long full-run renders
    if (encoder.encodeQueueSize > 12) {
      await encoder.flush();
    }

    if (i % 6 === 0) {
      onProgress?.(Math.round(((i + 1) / totalFrames) * 95));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  await encoder.flush();
  encoder.close();
  muxer.finalize();
  onProgress?.(100);

  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  return {
    blob,
    url: URL.createObjectURL(blob),
    extension: 'mp4',
    mimeType: 'video/mp4',
  };
}

async function encodeWithMediaRecorder(
  canvas: HTMLCanvasElement,
  totalFrames: number,
  fps: number,
  drawFrameAt: (idx: number) => void,
  onProgress?: (pct: number) => void
): Promise<RenderedClipResult> {
  const mimeCandidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm',
  ];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
  const extension: 'mp4' | 'webm' = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';

  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 3_500_000,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const donePromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
  });

  recorder.start();
  const frameMs = 1000 / fps;
  for (let i = 0; i < totalFrames; i++) {
    drawFrameAt(i);
    onProgress?.(Math.round(((i + 1) / totalFrames) * 98));
    await new Promise((r) => setTimeout(r, frameMs));
  }
  recorder.stop();
  const blob = await donePromise;
  onProgress?.(100);

  return {
    blob,
    url: URL.createObjectURL(blob),
    extension,
    mimeType,
  };
}

function pickBestHighlightWindow(
  frames: ReplayFrame[],
  hits: ReplayHit[],
  windowSec: number
): { startTime: number; endTime: number } {
  const minT = frames[0].t;
  const maxT = frames[frames.length - 1].t;
  if (maxT - minT <= windowSec) {
    return { startTime: minT, endTime: maxT };
  }

  let bestScore = -1;
  let bestEnd = maxT;
  const candidateEnds = [maxT, ...hits.map((h) => Math.min(maxT, h.t + 1.15))];

  for (const endT of candidateEnds) {
    const startT = Math.max(minT, endT - windowSec);
    let score = 0;
    for (const h of hits) {
      if (h.t >= startT + 0.3 && h.t <= endT - 0.25) {
        score += 12 + h.combo * 3;
      }
    }
    score += ((endT - minT) / Math.max(1, maxT - minT)) * 2;
    if (score > bestScore) {
      bestScore = score;
      bestEnd = endT;
    }
  }

  return {
    startTime: Math.max(minT, bestEnd - windowSec),
    endTime: bestEnd,
  };
}

function sampleFrame(frames: ReplayFrame[], t: number): ReplayFrame {
  if (t <= frames[0].t) return frames[0];
  const last = frames[frames.length - 1];
  if (t >= last.t) return last;

  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid;
  }

  const a = frames[lo];
  const b = frames[hi];

  // Never interpolate position across a Stage Checkpoint teleport!
  if (a.stageNumber !== b.stageNumber) {
    return t - a.t < b.t - t ? a : b;
  }

  const frac = THREE.MathUtils.clamp((t - a.t) / Math.max(0.0001, b.t - a.t), 0, 1);

  return {
    t,
    stageNumber: a.stageNumber,
    x: THREE.MathUtils.lerp(a.x, b.x, frac),
    y: THREE.MathUtils.lerp(a.y, b.y, frac),
    z: THREE.MathUtils.lerp(a.z, b.z, frac),
    travelYaw: lerpAngle(a.travelYaw, b.travelYaw, frac),
    visualYaw: lerpAngle(a.visualYaw, b.visualYaw, frac),
    pitch: THREE.MathUtils.lerp(a.pitch, b.pitch, frac),
    roll: THREE.MathUtils.lerp(a.roll, b.roll, frac),
    slipAngle: THREE.MathUtils.lerp(a.slipAngle, b.slipAngle, frac),
    speedMs: THREE.MathUtils.lerp(a.speedMs, b.speedMs, frac),
    isDrifting: frac < 0.5 ? a.isDrifting : b.isDrifting,
    isGutterHook: frac < 0.5 ? a.isGutterHook : b.isGutterHook,
    isFalling: frac < 0.5 ? a.isFalling : b.isFalling,
    steer: THREE.MathUtils.lerp(a.steer, b.steer, frac),
  };
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

async function buildReplayActor(hit: ReplayHit): Promise<ReplayMootActor> {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const accentMat = new THREE.MeshStandardMaterial({ color: hit.accentColor, roughness: 0.45 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x202636, roughness: 0.8 });

  const headCanvas = document.createElement('canvas');
  headCanvas.width = 256;
  headCanvas.height = 256;
  const hctx = headCanvas.getContext('2d')!;
  hctx.fillStyle = hit.accentColor;
  hctx.fillRect(0, 0, 256, 256);
  const avatarImg = hit.avatarUrl ? await loadImageSafe(hit.avatarUrl) : null;
  if (avatarImg) {
    hctx.drawImage(avatarImg, 0, 0, 256, 256);
  } else {
    hctx.fillStyle = '#fff';
    hctx.font = '900 88px system-ui, sans-serif';
    hctx.textAlign = 'center';
    hctx.textBaseline = 'middle';
    hctx.fillText(hit.handle.slice(1, 3).toUpperCase(), 128, 128);
  }
  hctx.strokeStyle = '#ffffff';
  hctx.lineWidth = 14;
  hctx.strokeRect(7, 7, 242, 242);
  const faceTex = new THREE.CanvasTexture(headCanvas);
  faceTex.colorSpace = THREE.SRGBColorSpace;
  const faceMat = new THREE.MeshBasicMaterial({ map: faceTex });

  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.65, 0.28), pantsMat);
  legL.position.set(-0.2, 0.34, 0);
  const legR = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.65, 0.28), pantsMat);
  legR.position.set(0.2, 0.34, 0);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.92, 0.52), accentMat);
  torso.position.set(0, 1.12, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.98, 0.98), [
    accentMat,
    accentMat,
    accentMat,
    accentMat,
    faceMat,
    faceMat,
  ]);
  head.position.set(0, 2.08, 0);
  body.add(legL, legR, torso, head);

  const tagCanvas = document.createElement('canvas');
  tagCanvas.width = 512;
  tagCanvas.height = 112;
  const tctx = tagCanvas.getContext('2d')!;
  tctx.fillStyle = 'rgba(10,14,28,0.9)';
  tctx.beginPath();
  tctx.roundRect(14, 14, 484, 84, 24);
  tctx.fill();
  tctx.strokeStyle = hit.accentColor;
  tctx.lineWidth = 7;
  tctx.stroke();
  tctx.fillStyle = '#ffffff';
  tctx.font = '800 42px system-ui, sans-serif';
  tctx.textAlign = 'center';
  tctx.textBaseline = 'middle';
  tctx.fillText(hit.handle, 256, 58);
  const tagTex = new THREE.CanvasTexture(tagCanvas);
  tagTex.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex, transparent: true, depthTest: false }));
  tag.scale.set(4.1, 0.9, 1);
  tag.position.set(0, 3.25, 0);
  root.add(tag);

  const portalGroup = new THREE.Group();
  portalGroup.position.set(hit.x, hit.y, hit.z);
  portalGroup.visible = false;
  const portalRing = new THREE.Mesh(
    new THREE.TorusGeometry(2.1, 0.24, 10, 28),
    new THREE.MeshBasicMaterial({ color: hit.accentColor, transparent: true, opacity: 0.95 })
  );
  portalRing.rotation.x = Math.PI / 2;
  portalRing.position.y = 0.4;
  const portalBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.75, 2.35, 38, 16, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x8df6ff,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  portalBeam.position.y = 19;
  portalGroup.add(portalRing, portalBeam);

  return { hit, root, body, portalGroup, portalRing, portalBeam };
}

function drawActionOverlay(
  ctx: CanvasRenderingContext2D,
  mode: ClipRenderMode,
  simTime: number,
  playbackSpeed: number,
  speedKmh: number,
  isDrifting: boolean,
  isGutterHook: boolean,
  stageLabel: string,
  recentHit: { handle: string; combo: number; alpha: number } | null
): void {
  if (speedKmh > 80 || isDrifting) {
    ctx.save();
    ctx.strokeStyle = isGutterHook ? 'rgba(0, 240, 255, 0.35)' : 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 2;
    const cx = CLIP_WIDTH / 2;
    const cy = CLIP_HEIGHT / 2;
    const maxR = Math.hypot(cx, cy);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + (speedKmh % 10) * 0.05;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * maxR * 0.68, cy + Math.sin(a) * maxR * 0.68);
      ctx.lineTo(cx + Math.cos(a) * maxR, cy + Math.sin(a) * maxR);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.save();
  // Top-left verified proof / site watermark pill
  const pillW = mode === 'full' ? 420 : 310;
  ctx.fillStyle = 'rgba(10, 14, 30, 0.8)';
  ctx.beginPath();
  ctx.roundRect(26, 22, pillW, 48, 10);
  ctx.fill();
  ctx.strokeStyle = mode === 'full' ? '#2dff88' : '#00e5ff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = mode === 'full' ? '#2dff88' : '#00e5ff';
  ctx.font = 'italic 900 20px system-ui, sans-serif';
  const mins = Math.floor(simTime / 60);
  const secs = (simTime % 60).toFixed(1).padStart(4, '0');
  const speedTag = playbackSpeed > 1 ? ` ${playbackSpeed}x` : '';
  ctx.fillText(
    mode === 'full' ? `✓ VERIFIED RUN ${mins}:${secs}${speedTag} • isekai.meme` : 'TRUCK-KUN // isekai.meme',
    42,
    53
  );

  // Bottom-right arcade speedometer
  ctx.fillStyle = 'rgba(10, 14, 30, 0.82)';
  ctx.beginPath();
  ctx.roundRect(CLIP_WIDTH - 266, CLIP_HEIGHT - 102, 240, 78, 12);
  ctx.fill();
  ctx.strokeStyle = isDrifting ? '#ff2a85' : '#00e5ff';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 900 44px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`${speedKmh}`, CLIP_WIDTH - 96, CLIP_HEIGHT - 46);
  ctx.fillStyle = '#00e5ff';
  ctx.font = '900 16px system-ui, sans-serif';
  ctx.fillText('KM/H', CLIP_WIDTH - 38, CLIP_HEIGHT - 48);
  ctx.fillStyle = isDrifting ? '#ff2a85' : '#ffd13b';
  ctx.font = 'italic 900 13px system-ui, sans-serif';
  ctx.fillText(isDrifting ? 'DRIFTING!!' : stageLabel, CLIP_WIDTH - 38, CLIP_HEIGHT - 78);

  if (recentHit) {
    ctx.globalAlpha = recentHit.alpha;
    ctx.fillStyle = 'rgba(22, 10, 46, 0.9)';
    ctx.beginPath();
    ctx.roundRect(CLIP_WIDTH / 2 - 290, 26, 580, 74, 14);
    ctx.fill();
    ctx.strokeStyle = '#ff2a85';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#00e5ff';
    ctx.font = '900 15px system-ui, sans-serif';
    ctx.fillText(`✦ ISEKAI DELIVERED • x${recentHit.combo} COMBO ✦`, CLIP_WIDTH / 2, 50);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 30px system-ui, sans-serif';
    ctx.fillText(`${recentHit.handle} GOT ISEKAI'D!`, CLIP_WIDTH / 2, 85);
  }
  ctx.restore();
}

function drawOutroCard(
  ctx: CanvasRenderingContext2D,
  summary: RunSummary,
  rankCtx: HighlightRankContext | null,
  goddessImg: HTMLImageElement | null,
  alpha: number
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  const isClear = summary.outcome === 'cleared';

  if (isClear && goddessImg) {
    ctx.drawImage(goddessImg, 0, 0, CLIP_WIDTH, CLIP_HEIGHT);
    const grad = ctx.createLinearGradient(0, 0, CLIP_WIDTH, 0);
    grad.addColorStop(0, 'rgba(10,12,30,0.2)');
    grad.addColorStop(0.5, 'rgba(10,12,30,0.72)');
    grad.addColorStop(1, 'rgba(8,10,24,0.94)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CLIP_WIDTH, CLIP_HEIGHT);
  } else {
    ctx.fillStyle = 'rgba(8, 11, 24, 0.78)';
    ctx.fillRect(0, 0, CLIP_WIDTH, CLIP_HEIGHT);
  }

  const cardW = 680;
  const cardH = 470;
  const cardX = isClear && goddessImg ? CLIP_WIDTH - cardW - 56 : (CLIP_WIDTH - cardW) / 2;
  const cardY = (CLIP_HEIGHT - cardH) / 2;

  ctx.fillStyle = 'rgba(10, 14, 32, 0.9)';
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, 22);
  ctx.fill();
  ctx.strokeStyle = isClear ? '#ffd13b' : '#ff2a55';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = isClear ? '#ffd13b' : '#ff2a55';
  ctx.font = 'italic 900 54px system-ui, sans-serif';
  ctx.fillText(isClear ? 'CLEAR!!' : 'MISSION FAILED', cardX + 38, cardY + 86);

  ctx.fillStyle = 'rgba(255, 209, 59, 0.14)';
  ctx.beginPath();
  ctx.roundRect(cardX + cardW - 134, cardY + 28, 96, 94, 14);
  ctx.fill();
  ctx.strokeStyle = '#ffd13b';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#00e5ff';
  ctx.font = '900 14px system-ui, sans-serif';
  ctx.fillText('RANK', cardX + cardW - 86, cardY + 52);
  ctx.fillStyle = '#ffd13b';
  ctx.font = 'italic 900 54px system-ui, sans-serif';
  ctx.fillText(summary.grade, cardX + cardW - 86, cardY + 106);

  ctx.textAlign = 'left';
  let rankBanner = `${summary.stageLabel} (${summary.stageNumber}/4)`;
  if (rankCtx) {
    const crown = rankCtx.rank <= 3 ? '👑 ' : rankCtx.rank <= 10 ? '🔥 TOP 10 • ' : rankCtx.rank <= 100 ? '⚡ TOP 100 • ' : '';
    const who = rankCtx.playerHandle ? `@${rankCtx.playerHandle} — ` : '';
    rankBanner = `${crown}${who}#${rankCtx.rank} OF ${rankCtx.totalPlayers} GLOBAL`;
  }
  ctx.fillStyle = '#00e5ff';
  ctx.font = '900 24px system-ui, sans-serif';
  ctx.fillText(rankBanner, cardX + 38, cardY + 136);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 900 72px system-ui, sans-serif';
  ctx.fillText(`${summary.score.toLocaleString()} PTS`, cardX + 38, cardY + 230);

  const stats = [
    { label: 'MOOTS ISEKAI\'D', val: `${summary.isekaiCount}` },
    { label: 'TOP SPEED', val: `${summary.topSpeedKmh} KM/H` },
    { label: 'DRIFT TIME', val: `${summary.driftSeconds}s` },
  ];
  stats.forEach((st, idx) => {
    const sx = cardX + 38 + idx * 206;
    const sy = cardY + 266;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.roundRect(sx, sy, 192, 86, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#93a4c7';
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.fillText(st.label, sx + 14, sy + 28);
    ctx.fillStyle = '#ffd13b';
    ctx.font = 'italic 900 32px system-ui, sans-serif';
    ctx.fillText(st.val, sx + 14, sy + 68);
  });

  ctx.fillStyle = 'rgba(255, 42, 133, 0.22)';
  ctx.beginPath();
  ctx.roundRect(cardX + 38, cardY + 382, cardW - 76, 56, 12);
  ctx.fill();
  ctx.strokeStyle = '#ff2a85';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 900 26px system-ui, sans-serif';
  ctx.fillText('BEAT MY SCORE 👉 isekai.meme', cardX + cardW / 2, cardY + 419);

  ctx.restore();
}

function loadImageSafe(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
