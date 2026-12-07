// Orthographic isometric camera with pan / pinch zoom / 90° rotate / follow.
import { ortho, lookAt, mul, invert } from '../engine/math.js';

export class IsoCam {
  constructor() {
    this.target = { x: -10, z: -6 };
    this.zoom = 52;            // half-height of view in world units
    this.yaw = Math.PI / 4;    // eye sits south-east of the target -> Bellwater (north) at the top
    this.yawTarget = this.yaw;
    this.pitch = 0.62;         // ~35°
    this.follow = true;
    this.w = 1; this.h = 1;
  }
  setSize(w, h) { this.w = w; this.h = h; }
  rotate(dir) { this.yawTarget += dir * Math.PI / 2; }
  update(dt, followPt) {
    this.yaw += (this.yawTarget - this.yaw) * Math.min(1, dt * 8);
    if (this.follow && followPt) {
      const k = Math.min(1, dt * 4);
      this.target.x += (followPt.x - this.target.x) * k;
      this.target.z += (followPt.z - this.target.z) * k;
    }
    this.compute();
  }
  eyeDir() { return [Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)]; }
  compute() {
    const d = this.eyeDir(), D = 600;
    const t = [this.target.x, 0, this.target.z];
    this.eye = [t[0] + d[0] * D, d[1] * D, t[2] + d[2] * D];
    this.view = lookAt(this.eye, t, [0, 1, 0]);
    const asp = this.w / this.h;
    this.proj = ortho(-this.zoom * asp, this.zoom * asp, -this.zoom, this.zoom, 10, 2600);
    this.vp = mul(this.proj, this.view);
    this.ivp = invert(this.vp);
  }
  // screen px -> point on ground plane y = gy
  ground(sx, sy, gy = 0) {
    const nx = (sx / this.w) * 2 - 1, ny = 1 - (sy / this.h) * 2;
    const un = (z) => {
      const m = this.ivp, x = nx, y = ny;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w];
    };
    const a = un(-1), b = un(1);
    const t = (gy - a[1]) / (b[1] - a[1]);
    return { x: a[0] + (b[0] - a[0]) * t, z: a[2] + (b[2] - a[2]) * t };
  }
  screen(x, y, z) {
    const m = this.vp;
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    return { x: (cx / cw * 0.5 + 0.5) * this.w, y: (1 - (cy / cw * 0.5 + 0.5)) * this.h };
  }
  // world vector for a screen-space direction (for the virtual stick): up on screen = away from camera
  stickToWorld(sx, sy) {
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);   // forward (screen up)
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);    // right
    return { x: rx * sx + fx * -sy, z: rz * sx + fz * -sy };
  }
  pan(dxPx, dyPx) {
    const a = this.ground(this.w / 2, this.h / 2), b = this.ground(this.w / 2 + dxPx, this.h / 2 + dyPx);
    this.target.x -= b.x - a.x; this.target.z -= b.z - a.z;
    const B = this.bounds || { x0: -820, x1: 420, z0: -420, z1: 580 };   // B3: bigger map; update 19: a terminal room when inside
    this.target.x = Math.max(B.x0, Math.min(B.x1, this.target.x));
    this.target.z = Math.max(B.z0, Math.min(B.z1, this.target.z));
    this.compute();
  }
  zoomBy(f) { this.zoom = Math.max(12, Math.min(this.bounds ? 70 : 420, this.zoom * f)); this.compute(); }
}
