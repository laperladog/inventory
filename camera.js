// Camera barcode scanner with duplicate-read protection.
import { scanImage } from './barcode.js';

export class CameraScanner {
  /**
   * @param {HTMLVideoElement} video
   * @param {{onCode:(r)=>void, onStatus?:(s)=>void, getRescanDelay?:()=>number}} opts
   */
  constructor(video, opts) {
    this.video = video; this.opts = opts;
    this.stream = null; this.running = false; this.track = null;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.lastSeen = new Map();   // code -> last time it was decoded in a frame
    this.lastEmit = null;        // { code, t }
    this.pending = null;         // first sighting awaiting confirmation
    this.detector = null;
    this.paused = false;
  }

  static supported() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }

  async start() {
    if (this.running) return;
    if (!CameraScanner.supported()) throw new Error('Camera is not available in this browser.');
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    this.video.setAttribute('playsinline', ''); this.video.muted = true;
    this.video.srcObject = this.stream;
    await this.video.play();
    this.track = this.stream.getVideoTracks()[0];
    try { await this.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (_) {}
    if ('BarcodeDetector' in window) {
      try {
        const fmts = await window.BarcodeDetector.getSupportedFormats();
        const want = ['upc_a', 'upc_e', 'ean_13', 'ean_8', 'code_128', 'code_39', 'itf'].filter((f) => fmts.includes(f));
        if (want.length) this.detector = new window.BarcodeDetector({ formats: want });
      } catch (_) { this.detector = null; }
    }
    this.running = true;
    this.loop();
  }

  stop() {
    this.running = false;
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null; this.track = null;
    this.video.srcObject = null;
  }

  capabilities() {
    try { return this.track && this.track.getCapabilities ? this.track.getCapabilities() : {}; } catch (_) { return {}; }
  }
  async setTorch(on) { try { await this.track.applyConstraints({ advanced: [{ torch: !!on }] }); return true; } catch (_) { return false; } }
  async setZoom(z) { try { await this.track.applyConstraints({ advanced: [{ zoom: z }] }); return true; } catch (_) { return false; } }

  async grab() {
    const v = this.video;
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return [];
    if (this.detector) {
      const res = await this.detector.detect(v);
      return res.map((r) => ({ text: r.rawValue, format: r.format, votes: 2 }));
    }
    // Center band of the frame (where the guide box is), at native resolution up to 1600px wide
    const bandH = Math.round(vh * 0.5);
    const scale = Math.min(1, 1600 / vw);
    const cw = Math.round(vw * scale), ch = Math.round(bandH * scale);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    this.ctx.drawImage(v, 0, Math.round((vh - bandH) / 2), vw, bandH, 0, 0, cw, ch);
    const img = this.ctx.getImageData(0, 0, cw, ch);
    return scanImage(img, { lines: 14, vertical: false });
  }

  async loop() {
    while (this.running) {
      const t0 = performance.now();
      if (!this.paused) {
        try {
          const results = await this.grab();
          this.handle(results, Date.now());
        } catch (e) { this.opts.onStatus && this.opts.onStatus('error: ' + e.message); }
      }
      const dt = performance.now() - t0;
      await new Promise((r) => setTimeout(r, Math.max(30, 90 - dt)));
    }
  }

  /** Decide which decoded codes become counted scans. Exposed for testing. */
  handle(results, now) {
    const delay = (this.opts.getRescanDelay ? this.opts.getRescanDelay() : 1.0) * 1000;
    const seenNow = new Set();
    for (const r of results) {
      const code = r.text;
      seenNow.add(code);
      const prevSeen = this.lastSeen.get(code);
      this.lastSeen.set(code, now);
      // "returned" = this code was out of view for at least `delay` ms (or never seen)
      const returned = prevSeen === undefined || now - prevSeen >= delay;
      // Require confirmation: 2+ scan lines agree in this frame, or seen in the previous frame too
      let eligible;
      if (r.votes >= 2) eligible = returned;
      else if (this.pending && this.pending.code === code && now - this.pending.t < 600) eligible = this.pending.returned;
      else { this.pending = { code, t: now, returned }; continue; }
      this.pending = null;
      const sameAsLast = this.lastEmit && this.lastEmit.code === code;
      // Same product: only count again after it has been out of view for `delay` ms
      if (sameAsLast && !eligible) continue;
      if (sameAsLast && now - this.lastEmit.t < 350) continue;
      this.lastEmit = { code, t: now };
      this.opts.onCode && this.opts.onCode(r);
      break; // one product per frame
    }
    if (this.lastSeen.size > 50) for (const [k, t] of this.lastSeen) if (now - t > 10000) this.lastSeen.delete(k);
  }
}
