import * as THREE from 'three';
import { CliffFallMarker } from '../types';

interface GhostNode {
  marker: CliffFallMarker;
  sprite: THREE.Sprite;
  baseScaleX: number;
  baseScaleY: number;
  baseY: number;
  phase: number;
  echoTruck: THREE.Group | null;
  echoVel: THREE.Vector3;
  echoSpin: THREE.Vector3;
}

/**
 * Mario Maker-style cliff wipeout markers ("✕ @handle")!
 * Shows where other drivers flew off the open mountain cliffs, and when YOU
 * wipe out, pops nearby markers + ghostly falling kei-truck echoes into view!
 */
export class CliffGhosts {
  public readonly group = new THREE.Group();
  private nodes: GhostNode[] = [];
  private wipeoutRevealActive = false;
  private wipeoutTimer = 0;

  private readonly echoBodyGeo = new THREE.BoxGeometry(1.5, 1.3, 3.2);
  private readonly echoMat = new THREE.MeshBasicMaterial({
    color: 0xff3b6b,
    transparent: true,
    opacity: 0.42,
    wireframe: false,
  });

  constructor(scene: THREE.Scene) {
    this.group.visible = false;
    scene.add(this.group);
  }

  public clear(): void {
    for (const n of this.nodes) {
      this.group.remove(n.sprite);
      const mat = n.sprite.material as THREE.SpriteMaterial;
      mat.map?.dispose();
      mat.dispose();
      if (n.echoTruck) {
        this.group.remove(n.echoTruck);
      }
    }
    this.nodes = [];
    this.wipeoutRevealActive = false;
    this.wipeoutTimer = 0;
    this.group.visible = false;
  }

  public setStageMarkers(markers: CliffFallMarker[]): void {
    this.clear();
    // Stay hidden during normal driving — only reveal Mario Maker-style when YOU fall off!
    this.group.visible = false;
    // Cap visible markers to keep draw calls silky smooth on mobile
    const capped = markers.slice(0, 32);
    capped.forEach((m, idx) => {
      const sprite = this.createMarioMakerXSprite(m.handle);
      const baseY = m.y + 2.35;
      sprite.position.set(m.x, baseY, m.z);
      const baseScaleX = 3.2;
      const baseScaleY = 2.05;
      sprite.scale.set(baseScaleX, baseScaleY, 1);
      this.group.add(sprite);

      this.nodes.push({
        marker: m,
        sprite,
        baseScaleX,
        baseScaleY,
        baseY,
        phase: idx * 0.91,
        echoTruck: null,
        echoVel: new THREE.Vector3(),
        echoSpin: new THREE.Vector3(),
      });
    });
  }

  /**
   * Dramatic Mario Maker reveal right when YOU fly off a cliff:
   * Highlights nearby ✕ death markers and spawns ghostly tumbling truck echoes!
   */
  public triggerWipeoutReveal(fallPos: THREE.Vector3): void {
    this.wipeoutRevealActive = true;
    this.wipeoutTimer = 0;
    this.group.visible = true;

    let echoesSpawned = 0;
    for (const n of this.nodes) {
      const dist = Math.hypot(n.marker.x - fallPos.x, n.marker.z - fallPos.z);
      if (dist < 140 && echoesSpawned < 8) {
        echoesSpawned++;
        const echo = new THREE.Group();
        const box = new THREE.Mesh(this.echoBodyGeo, this.echoMat);
        echo.add(box);
        echo.position.set(n.marker.x, n.marker.y + 0.8, n.marker.z);
        this.group.add(echo);
        n.echoTruck = echo;
        n.echoVel.set((Math.random() - 0.5) * 9, 2.5 + Math.random() * 4.5, (Math.random() - 0.5) * 9);
        n.echoSpin.set(2.5 + Math.random() * 3, 2.0 + Math.random() * 3, 3.0 + Math.random() * 3);
      }
    }
  }

  public update(dt: number, elapsed: number): void {
    if (!this.wipeoutRevealActive) return;
    this.wipeoutTimer += dt;

    // Snappy Mario Maker pop-in scale spring (0 -> 1.38)
    const intro = Math.min(1, this.wipeoutTimer / 0.18);
    const spring = intro < 1 ? 0.2 + intro * 1.32 : 1.35 + Math.sin(this.wipeoutTimer * 10) * 0.08;

    for (const n of this.nodes) {
      const bob = Math.sin(elapsed * 2.8 + n.phase) * 0.24;
      n.sprite.position.y = n.baseY + bob;
      n.sprite.scale.set(n.baseScaleX * spring, n.baseScaleY * spring, 1);
      (n.sprite.material as THREE.SpriteMaterial).opacity = Math.min(0.98, intro * 1.1);

      if (n.echoTruck) {
        n.echoVel.y -= 20 * dt;
        n.echoTruck.position.addScaledVector(n.echoVel, dt);
        n.echoTruck.rotation.x += n.echoSpin.x * dt;
        n.echoTruck.rotation.y += n.echoSpin.y * dt;
        n.echoTruck.rotation.z += n.echoSpin.z * dt;
      }
    }
  }

  private createMarioMakerXSprite(handle: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 164;
    const ctx = canvas.getContext('2d')!;

    // Iconic bold Mario Maker red "✕" with crisp white outline
    const cx = 128;
    const cy = 62;
    const r = 34;

    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy - r);
    ctx.lineTo(cx + r, cy + r);
    ctx.moveTo(cx + r, cy - r);
    ctx.lineTo(cx - r, cy + r);
    ctx.stroke();

    ctx.strokeStyle = '#ff2244';
    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy - r);
    ctx.lineTo(cx + r, cy + r);
    ctx.moveTo(cx + r, cy - r);
    ctx.lineTo(cx - r, cy + r);
    ctx.stroke();

    // Small dark pill underneath with the driver's handle
    const cleanHandle = handle.length > 14 ? `${handle.slice(0, 13)}…` : handle;
    ctx.fillStyle = 'rgba(12, 8, 22, 0.85)';
    ctx.beginPath();
    ctx.roundRect(22, 114, 212, 40, 16);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 42, 85, 0.85)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#ffe5ec';
    ctx.font = '800 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cleanHandle, 128, 135);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    return new THREE.Sprite(mat);
  }
}
