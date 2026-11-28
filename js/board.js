// Mapa: canvas com pan/zoom, grid, tokens, itens (mapas, desenhos e extensões), régua, ping,
// seleção com alças de redimensionar, ferramentas de desenho e névoa de guerra.
import { uid } from "./net.js?v=202611281332";

export const SCENE_ID = "scene"; // primeira cena (as outras têm id próprio)
export const DEFAULT_SCENE = { name: "Cena 1", mapUrl: "", mapW: 1400, mapH: 1000, grid: 70, gridOn: true, gridColor: "#ffffff", gridAlpha: 0.18, unit: 1.5, unitName: "m" };

const rgba = (c, a = 1) => {
  if (!c) return `rgba(0,0,0,${a})`;
  if (c === "white") c = "#ffffff"; else if (c === "black") c = "#000000";
  if (c[0] !== "#") return c;
  let h = c.slice(1); if (h.length === 3) h = [...h].map(x => x + x).join("");
  const n = parseInt(h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const textOf = (t) => {
  if (!t) return "";
  if (t.type === "PLAIN" || !Array.isArray(t.richText)) return t.plainText || "";
  const walk = (n) => n.text ?? (n.children || []).map(walk).join("");
  return t.richText.map(walk).join("\n") || t.plainText || "";
};
const distSeg = (p, a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  let t = l ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};
const HANDLE = 9; // px na tela

export class Board {
  constructor(canvas, app) {
    this.cv = canvas;
    this.g = canvas.getContext("2d");
    this.fogCv = document.createElement("canvas");
    this.fg = this.fogCv.getContext("2d");
    this.mctx = document.createElement("canvas").getContext("2d");
    this.app = app;
    this.net = app.net;
    this.cam = { x: 0, y: 0, z: 1 };
    this.tool = "move";
    this.imgs = new Map();
    this.drag = null;
    this.resizing = null;
    this.sketch = null;   // desenho em andamento
    this.fogDraft = null; // névoa em andamento
    this.livePos = new Map();
    this.rulers = new Map();
    this.pings = [];
    this.selected = null;
    this.selection = [];
    this.dirty = true;
    this._bind();
    this._resize();
    new ResizeObserver(() => this._resize()).observe(canvas.parentElement);
    const loop = () => { if (this.dirty || this.pings.length) this._draw(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    this.net.onLive((ev, p) => this._onLive(ev, p));
  }

  get scene() { return { ...DEFAULT_SCENE, ...(this.net.get(this.app.sceneId)?.data || {}), ...(this.app._scPending || {}) }; }
  invalidate() { this.dirty = true; }

  _resize() {
    const r = this.cv.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.cv.width = this.fogCv.width = r.width * dpr; this.cv.height = this.fogCv.height = r.height * dpr;
    this.cv.style.width = r.width + "px"; this.cv.style.height = r.height + "px";
    this.dpr = dpr; this.w = r.width; this.h = r.height;
    this.dirty = true;
  }

  mapItems() { return this.app.obr ? this.app.obr.sceneItems().filter(i => i.layer === "MAP" && i.type === "IMAGE") : []; }
  // área do "mundo": as imagens na camada de mapa (ou uma área padrão quando a cena está vazia)
  worldBounds() {
    const s = this.scene, maps = this.mapItems();
    let x0 = 0, y0 = 0, x1 = s.mapW, y1 = s.mapH;
    if (maps.length && !s.mapUrl) { x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity; }
    for (const it of maps) {
      const b = this.app.obr.bounds(this._dragged(it));
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x0 + b.w); y1 = Math.max(y1, b.y0 + b.h);
    }
    return { x0, y0, x1, y1 };
  }
  fit() {
    const w = this.worldBounds();
    this.fitBounds({ min: { x: w.x0, y: w.y0 }, max: { x: w.x1, y: w.y1 } }, 40, 2);
  }
  fitBounds(b, pad = 40, maxZ = 3) {
    const w = Math.max(1, b.max.x - b.min.x), h = Math.max(1, b.max.y - b.min.y);
    const z = Math.max(0.05, Math.min((this.w - pad * 2) / w, (this.h - pad * 2) / h, maxZ));
    this.cam = { z, x: this.w / 2 - (b.min.x + w / 2) * z, y: this.h / 2 - (b.min.y + h / 2) * z };
    this.dirty = true;
  }

  toWorld(sx, sy) { return { x: (sx - this.cam.x) / this.cam.z, y: (sy - this.cam.y) / this.cam.z }; }
  toScreen(x, y) { return { x: x * this.cam.z + this.cam.x, y: y * this.cam.z + this.cam.y }; }
  _evPos(e) { const r = this.cv.getBoundingClientRect(); return { sx: e.clientX - r.left, sy: e.clientY - r.top }; }

  img(url) {
    if (!url) return null;
    let im = this.imgs.get(url);
    if (!im) {
      im = new Image(); im.crossOrigin = "anonymous";
      im.onload = () => { this.dirty = true; };
      im.onerror = () => { if (!im._retried) { im._retried = true; im.removeAttribute("crossorigin"); im.src = url; } };
      im.src = url; this.imgs.set(url, im);
    }
    return im.complete && im.naturalWidth ? im : null;
  }

  tokenPos(t) {
    if (this.drag && this.drag.id === t.id) return { x: this.drag.x, y: this.drag.y };
    const lp = this.livePos.get(t.id);
    if (lp && performance.now() - lp.t < 3000) return lp;
    return { x: t.data.x, y: t.data.y };
  }

  // ---------- acerto de clique ----------
  hit(wx, wy, { only } = {}) {
    const list = this.app.obr.renderList();
    const g = this.scene.grid, gm = this.app.isGM, tol = 6 / this.cam.z;
    for (let i = list.length - 1; i >= 0; i--) {
      const o = list[i], it = o.it;
      if (only && !only(o)) continue;
      if (it.disableHit || it.layer === "GRID" || it.layer === "POST_PROCESS" || it.layer === "FOG") continue;
      if (it.layer === "MAP" && !gm) continue; // só o mestre seleciona o mapa
      if (o.token) {
        const p = this.tokenPos(o.token), r = (o.token.data.size || 1) * g / 2;
        if (Math.abs(wx - p.x) <= r && Math.abs(wy - p.y) <= r) return o;
        continue;
      }
      if (it.layer !== "ATTACHMENT" && it.layer !== "MAP" && it.locked && !gm) continue;
      const d = this._dragged(it);
      if (d.type === "LINE" || d.type === "CURVE") {
        const pts = (d.points?.length ? d.points : [d.startPosition, d.endPosition]).map(q => ({ x: q.x * (d.scale?.x ?? 1) + d.position.x, y: q.y * (d.scale?.y ?? 1) + d.position.y }));
        const lim = Math.max(tol, (d.style?.strokeWidth || 2) / 2 + tol / 2);
        for (let k = 1; k < pts.length; k++) if (distSeg({ x: wx, y: wy }, pts[k - 1], pts[k]) <= lim) return o;
        continue;
      }
      const b = this.app.obr.bounds(d);
      if (b.w > 20000 || b.h > 20000) continue; // telas cheias de efeito não pegam clique
      if (wx >= b.x0 && wx <= b.x0 + b.w && wy >= b.y0 && wy <= b.y0 + b.h) return o;
    }
    return null;
  }
  _dragged(it) {
    if (this.resizing && this.resizing.id === it.id) return { ...it, position: this.resizing.position, scale: this.resizing.scale };
    if (this.drag && this.drag.id === it.id) return { ...it, position: { x: this.drag.x, y: this.drag.y } };
    return it;
  }

  isMine(it) { return it.createdUserId === this.app.me.id; }
  canMove(o) {
    if (o.token) { const t = o.token; return this.app.isGM || (t.data.owner && t.data.owner === this.app.me.id) || t.data.free; }
    const it = o.it;
    if (it.locked || it.attachedTo) return false;
    return o.local || this.app.isGM || this.isMine(it);
  }
  canResize(o) {
    if (!o || o.token || o.local) return false;
    const it = o.it;
    if (it.locked || it.attachedTo || !["IMAGE", "SHAPE", "TEXT", "CURVE", "LINE"].includes(it.type)) return false;
    return this.app.isGM || this.isMine(it);
  }
  canDelete(o) {
    if (o.token) return this.app.isGM || o.token.data.owner === this.app.me.id;
    if (o.local) return false;
    return this.app.isGM || this.isMine(o.it);
  }

  snap(x, y, size) {
    const g = this.scene.grid;
    const off = (size % 2 === 1) ? g / 2 : 0;
    return { x: Math.round((x - off) / g) * g + off, y: Math.round((y - off) / g) * g + off };
  }

  select(id) { this.selectMany(id ? [id] : []); }
  selectMany(ids) {
    this.selection = [...(ids || [])];
    this.selected = this.selection[0] || null;
    this.dirty = true;
    this.app.onSelect(this.selected);
    this.app.obr?.setSelection(this.selection);
  }
  selectedObj() {
    if (this.selection.length !== 1) return null;
    return this.app.obr.renderList().find(o => o.it.id === this.selected) || null;
  }

  // alças do item selecionado (em coordenadas de tela)
  _handles() {
    const o = this.selectedObj();
    if (!o || !this.canResize(o)) return null;
    const b = this.app.obr.bounds(this._dragged(o.it));
    const a = this.toScreen(b.x0, b.y0), c = this.toScreen(b.x0 + b.w, b.y0 + b.h);
    return { o, b, pts: { nw: { x: a.x, y: a.y }, ne: { x: c.x, y: a.y }, sw: { x: a.x, y: c.y }, se: { x: c.x, y: c.y } } };
  }
  _hitHandle(sx, sy) {
    const h = this._handles(); if (!h) return null;
    for (const [k, p] of Object.entries(h.pts)) if (Math.abs(sx - p.x) <= HANDLE && Math.abs(sy - p.y) <= HANDLE) return { corner: k, ...h };
    return null;
  }
  // novo tamanho a partir do canto arrastado; o canto oposto fica parado
  _resizeTo(st, w, free) {
    const b = st.b, it = st.o.it;
    const ax = st.corner.includes("w") ? b.x0 + b.w : b.x0, ay = st.corner.includes("n") ? b.y0 + b.h : b.y0;
    let nw = Math.max(8, Math.abs(w.x - ax)), nh = Math.max(8, Math.abs(w.y - ay));
    if (!free) { const k = Math.max(nw / b.w, nh / b.h); nw = b.w * k; nh = b.h * k; }
    const x0 = st.corner.includes("w") ? ax - nw : ax, y0 = st.corner.includes("n") ? ay - nh : ay;
    const obr = this.app.obr;
    const base = obr.bounds({ ...it, scale: { x: 1, y: 1 } });
    const sgx = Math.sign(it.scale?.x ?? 1) || 1, sgy = Math.sign(it.scale?.y ?? 1) || 1;
    const scale = { x: sgx * nw / Math.max(base.w, 0.001), y: sgy * nh / Math.max(base.h, 0.001) };
    const b2 = obr.bounds({ ...it, scale });
    this.resizing = { id: it.id, scale, position: { x: it.position.x + x0 - b2.x0, y: it.position.y + y0 - b2.y0 } };
  }

  // ---------- eventos ----------
  _bind() {
    const cv = this.cv;
    let pan = null, lastLive = 0, ruler = null, rdown = null, pendingSel = null, resize = null;
    cv.addEventListener("contextmenu", e => e.preventDefault());
    cv.addEventListener("pointerdown", (e) => {
      if (this._textBox) return;
      cv.setPointerCapture(e.pointerId);
      this.app.hideMenu();
      const { sx, sy } = this._evPos(e);
      const w = this.toWorld(sx, sy);
      if (e.button === 1) { pan = { sx, sy, cx: this.cam.x, cy: this.cam.y }; return; }
      if (e.button === 0 && e.shiftKey && this.tool === "move") { this._ping(w); return; }
      if (e.button === 2) { rdown = { sx, sy, o: this.hit(w.x, w.y) }; pan = { sx, sy, cx: this.cam.x, cy: this.cam.y }; return; }
      if (e.button !== 0) return;
      if (this.tool === "ruler") { const a = this._cellCenter(w); ruler = { a, b: a }; this._setRuler(this.app.me.id, ruler); return; }
      if (this.tool === "draw") { this._drawDown(w, sx, sy, e); return; }
      if (this.tool === "fog" && this.app.isGM) { this._fogDown(w, e); return; }
      // ferramenta mover
      const hh = this._hitHandle(sx, sy);
      if (hh) { resize = hh; return; }
      const o = this.hit(w.x, w.y);
      if (o) {
        if (o.it.layer === "MAP" && !this.selection.includes(o.it.id)) {
          // mapa: clique seleciona, arrastar sem selecionar navega
          pendingSel = o; pan = { sx, sy, cx: this.cam.x, cy: this.cam.y, moved: false };
          return;
        }
        if (!this.selection.includes(o.it.id)) this.select(o.it.id);
        if (this.canMove(o)) {
          const p = o.token ? this.tokenPos(o.token) : o.it.position;
          this.drag = { id: o.it.id, token: !!o.token, local: o.local, ox: w.x - p.x, oy: w.y - p.y, x: p.x, y: p.y, moved: false, map: o.it.layer === "MAP" };
        } else if (o.it.layer === "MAP") pan = { sx, sy, cx: this.cam.x, cy: this.cam.y };
        return;
      }
      this.select(null);
      pan = { sx, sy, cx: this.cam.x, cy: this.cam.y };
    });
    cv.addEventListener("pointermove", (e) => {
      const { sx, sy } = this._evPos(e);
      const w = this.toWorld(sx, sy);
      this._hover = w;
      if (rdown && Math.hypot(sx - rdown.sx, sy - rdown.sy) > 5) rdown = null;
      if (resize) { this._resizeTo(resize, w, resize.o.it.type === "IMAGE" ? e.shiftKey : !e.shiftKey); this.dirty = true; return; }
      if (ruler) {
        ruler.b = this._cellCenter(w); this._setRuler(this.app.me.id, ruler);
        const now = performance.now(); if (now - lastLive > 50) { lastLive = now; this.net.live("ruler", { who: this.app.me.id, name: this.app.me.name, a: ruler.a, b: ruler.b }); }
        return;
      }
      if (this.sketch && this.sketch.down) { this._drawMove(w, e); return; }
      if (this.fogDraft) { this._fogMove(w); }
      if (this.drag) {
        this.drag.x = w.x - this.drag.ox; this.drag.y = w.y - this.drag.oy; this.drag.moved = true; this.dirty = true;
        const now = performance.now();
        if (this.drag.token && now - lastLive > 40) { lastLive = now; this.net.live("move", { id: this.drag.id, x: this.drag.x, y: this.drag.y }); }
        return;
      }
      if (pan) {
        if (Math.hypot(sx - pan.sx, sy - pan.sy) > 4) { pan.moved = true; pendingSel = null; }
        this.cam.x = pan.cx + sx - pan.sx; this.cam.y = pan.cy + sy - pan.sy; this.dirty = true;
      }
      if (this.tool === "draw" || this.tool === "fog") this.dirty = true;
      // cursor sobre as alças
      if (this.tool === "move" && !pan) { const hh = this._hitHandle(sx, sy); cv.style.cursor = hh ? (hh.corner === "nw" || hh.corner === "se" ? "nwse-resize" : "nesw-resize") : ""; }
    });
    const end = (e) => {
      const { sx, sy } = this._evPos(e);
      const w = this.toWorld(sx, sy);
      if (resize) {
        const r = this.resizing; resize = null;
        if (r) {
          const it = this.app.obr.sceneItems().find(i => i.id === r.id);
          this.app.obr.updateItems([{ id: r.id, type: it?.type || "", scale: r.scale, position: r.position }], false).then(() => { this.resizing = null; this.dirty = true; });
        }
        return;
      }
      if (ruler) { ruler = null; this.rulers.delete(this.app.me.id); this.net.live("ruler", { who: this.app.me.id, clear: true }); this.dirty = true; }
      if (this.sketch && this.sketch.down) this._drawUp(w, e);
      if (this.fogDraft && this.fogDraft.shape === "rect") this._fogUp(w);
      if (this.drag) {
        const d = this.drag; this.drag = null;
        if (d.moved) {
          if (d.token) {
            const t = this.net.get(d.id);
            if (t) { const p = this.snap(d.x, d.y, t.data.size || 1); this.net.put({ ...t, data: { ...t.data, x: p.x, y: p.y } }); }
          } else {
            this.app.obr.updateItems([{ id: d.id, type: "", position: { x: d.x, y: d.y } }], d.local);
          }
        }
        this.dirty = true;
      }
      if (pendingSel && e?.type === "pointerup") { this.select(pendingSel.it.id); }
      pendingSel = null;
      if (rdown && e?.type === "pointerup") {
        const o = rdown.o; rdown = null;
        if (o) { if (!this.selection.includes(o.it.id)) this.select(o.it.id); this.app.showMenu(e.clientX, e.clientY, o); }
      }
      pan = null;
    };
    cv.addEventListener("pointerup", end);
    cv.addEventListener("pointercancel", end);
    cv.addEventListener("dblclick", () => { if (this.fogDraft?.shape === "poly") this._fogClose(); });
    cv.addEventListener("pointerleave", () => { this._hover = null; this.dirty = true; });
    cv.addEventListener("wheel", (e) => {
      e.preventDefault();
      const { sx, sy } = this._evPos(e);
      const f = Math.exp(-e.deltaY * 0.0015);
      const z = Math.min(8, Math.max(0.03, this.cam.z * f));
      const w = this.toWorld(sx, sy);
      this.cam.z = z; this.cam.x = sx - w.x * z; this.cam.y = sy - w.y * z; this.dirty = true;
    }, { passive: false });
    window.addEventListener("keydown", (e) => {
      if (e.target.closest("input,textarea,select,[contenteditable]")) return;
      if (e.key === "Delete" || e.key === "Backspace") { if (this.selection.length) this.app.deleteSelected(); }
      else if (e.key === "Enter" && this.fogDraft?.shape === "poly") this._fogClose();
      else if (e.key === "Escape") { this.fogDraft = null; this.sketch = null; this.select(null); this.app.hideMenu(); this.dirty = true; }
      else if (e.ctrlKey || e.metaKey || e.altKey) return;
      else if (e.key === "r" || e.key === "R") this.app.setTool(this.tool === "ruler" ? "move" : "ruler");
      else if (e.key === "d" || e.key === "D") this.app.setTool(this.tool === "draw" ? "move" : "draw");
      else if ((e.key === "f" || e.key === "F") && this.app.isGM) this.app.setTool(this.tool === "fog" ? "move" : "fog");
      else if (e.key === "v" || e.key === "V") this.app.setTool("move");
    });
  }

  _cellCenter(w) { const g = this.scene.grid; return { x: Math.floor(w.x / g) * g + g / 2, y: Math.floor(w.y / g) * g + g / 2 }; }
  _setRuler(who, r) { this.rulers.set(who, { ...r, t: performance.now(), name: who === this.app.me.id ? "" : r.name }); this.dirty = true; }
  _ping(w) { this.pings.push({ ...w, t: performance.now(), color: this.app.me.color }); this.net.live("ping", { x: w.x, y: w.y, color: this.app.me.color, scene: this.app.sceneId }); }

  _onLive(ev, p) {
    if (ev === "move") { this.livePos.set(p.id, { x: p.x, y: p.y, t: performance.now() }); }
    else if (ev === "ruler") { if (p.clear) this.rulers.delete(p.who); else this._setRuler(p.who, p); }
    else if (ev === "ping") { if (p.scene && p.scene !== this.app.sceneId) return; this.pings.push({ x: p.x, y: p.y, color: p.color, t: performance.now() }); }
    else return;
    this.dirty = true;
  }
  tokenSaved(id) { this.livePos.delete(id); this.dirty = true; }

  // ---------- ferramenta de desenho ----------
  _newItem(type, extra) {
    const now = new Date().toISOString();
    return {
      id: uid(14), type, name: "Desenho", visible: true, locked: false, layer: "DRAWING",
      position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1 }, zIndex: Date.now(),
      createdUserId: this.app.me.id, lastModified: now, lastModifiedUserId: this.app.me.id, metadata: {}, ...extra,
    };
  }
  _style() {
    const o = this.app.drawOpts;
    return { strokeColor: o.color, strokeOpacity: 1, strokeWidth: o.width, strokeDash: [], fillColor: o.color, fillOpacity: o.fill ? 0.25 : 0 };
  }
  _drawDown(w, sx, sy) {
    const o = this.app.drawOpts;
    if (o.shape === "erase") { this._erase(w); this.sketch = { shape: "erase", down: true }; return; }
    if (o.shape === "text") { this._openTextBox(w, sx, sy); return; }
    this.sketch = { shape: o.shape, down: true, a: w, b: w, pts: [{ x: w.x, y: w.y }], lastS: { x: sx, y: sy } };
  }
  _drawMove(w, e) {
    const s = this.sketch;
    if (s.shape === "erase") { this._erase(w); return; }
    s.b = w;
    if (s.shape === "pen") {
      const sc = this.toScreen(w.x, w.y);
      if (Math.hypot(sc.x - s.lastS.x, sc.y - s.lastS.y) >= 3) { s.pts.push({ x: w.x, y: w.y }); s.lastS = sc; }
    }
    if (s.shape === "line" && e.shiftKey) { // ângulos de 45°
      const dx = w.x - s.a.x, dy = w.y - s.a.y, ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), r = Math.hypot(dx, dy);
      s.b = { x: s.a.x + Math.cos(ang) * r, y: s.a.y + Math.sin(ang) * r };
    }
    this.dirty = true;
  }
  _drawUp() {
    const s = this.sketch; this.sketch = null; this.dirty = true;
    if (!s || s.shape === "erase") return;
    const a = s.a, b = s.b, style = this._style();
    const tiny = Math.hypot(b.x - a.x, b.y - a.y) * this.cam.z < 4;
    let it = null;
    if (s.shape === "pen") {
      if (s.pts.length < 2) return;
      const p0 = s.pts[0];
      it = this._newItem("CURVE", { position: { ...p0 }, points: s.pts.map(q => ({ x: q.x - p0.x, y: q.y - p0.y })), style: { ...style, fillOpacity: 0, tension: 0.4, closed: false } });
    } else if (tiny) return;
    else if (s.shape === "line") it = this._newItem("LINE", { position: { ...a }, startPosition: { x: 0, y: 0 }, endPosition: { x: b.x - a.x, y: b.y - a.y }, style });
    else if (s.shape === "rect") it = this._newItem("SHAPE", { shapeType: "RECTANGLE", position: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y), style });
    else if (s.shape === "circle") { const r = Math.hypot(b.x - a.x, b.y - a.y); it = this._newItem("SHAPE", { shapeType: "CIRCLE", position: { ...a }, width: r * 2, height: r * 2, style }); }
    if (it) this.app.obr.addItems([it], false);
  }
  _erase(w) {
    const o = this.hit(w.x, w.y, { only: (o) => !o.token && !o.local && (o.it.layer === "DRAWING" || (o.it.type === "TEXT" && o.it.layer === "TEXT")) && this.canDelete(o) });
    if (o) this.app.obr.deleteItems([o.it.id], false);
  }
  _openTextBox(w, sx, sy) {
    const box = document.createElement("textarea");
    box.className = "map-text"; box.rows = 1; box.placeholder = "Escreva e aperte Enter";
    const o = this.app.drawOpts, fs = Math.max(12, o.font * this.cam.z);
    Object.assign(box.style, { left: sx + "px", top: sy + "px", color: o.color, fontSize: fs + "px" });
    this.cv.parentElement.appendChild(box);
    this._textBox = box;
    setTimeout(() => box.focus(), 0);
    let done = false;
    const finish = (ok) => {
      if (done) return; done = true;
      const txt = box.value.trim(); box.remove(); this._textBox = null;
      if (!ok || !txt) return;
      const it = this._newItem("TEXT", {
        layer: "TEXT", name: "Texto", position: { ...w }, textItemType: "TEXT",
        text: { type: "PLAIN", plainText: txt, richText: txt.split("\n").map(l => ({ type: "paragraph", children: [{ text: l }] })),
          style: { padding: 4, fontFamily: "Inter", fontSize: o.font, fontWeight: 600, textAlign: "LEFT", textAlignVertical: "TOP", fillColor: o.color, fillOpacity: 1, strokeColor: "#000000", strokeOpacity: 0.85, strokeWidth: Math.max(2, o.font / 8), lineHeight: 1.3 },
          width: "AUTO", height: "AUTO" },
      });
      this.app.obr.addItems([it], false);
    };
    box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(true); } if (e.key === "Escape") finish(false); });
    box.addEventListener("blur", () => finish(true));
  }

  // ---------- névoa de guerra ----------
  fogList() { return this.net.all("fog").filter(f => this.app.inScene(f)).sort((a, b) => (a.data.ts || 0) - (b.data.ts || 0)); }
  _fogDown(w) {
    const o = this.app.fogOpts;
    if (o.shape === "rect") { this.fogDraft = { shape: "rect", a: w, b: w }; return; }
    // polígono: cada clique é um ponto; fechar clicando no primeiro, com duplo clique ou Enter
    if (!this.fogDraft) { this.fogDraft = { shape: "poly", pts: [w] }; this.dirty = true; return; }
    const first = this.toScreen(this.fogDraft.pts[0].x, this.fogDraft.pts[0].y), here = this.toScreen(w.x, w.y);
    if (this.fogDraft.pts.length >= 3 && Math.hypot(first.x - here.x, first.y - here.y) < 12) return this._fogClose();
    this.fogDraft.pts.push(w); this.dirty = true;
  }
  _fogMove(w) { if (this.fogDraft.shape === "rect") this.fogDraft.b = w; this.dirty = true; }
  _fogUp(w) {
    const d = this.fogDraft; this.fogDraft = null; this.dirty = true;
    const a = d.a, b = w;
    if (Math.abs(b.x - a.x) * this.cam.z < 4 || Math.abs(b.y - a.y) * this.cam.z < 4) return;
    this.addFog([{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }, { x: a.x, y: b.y }]);
  }
  _fogClose() {
    const d = this.fogDraft; this.fogDraft = null; this.dirty = true;
    if (!d || d.pts.length < 3) return;
    this.addFog(d.pts.map(p => ({ x: p.x, y: p.y })));
  }
  addFog(pts, mode = this.app.fogOpts.mode) {
    return this.net.put({ kind: "fog", data: { scene: this.app.sceneId, mode, pts, ts: Date.now(), by: this.app.me.id } });
  }

  // ---------- texto ----------
  _font(st) { return `${st.fontWeight || 400} ${st.fontSize || 16}px ${st.fontFamily && st.fontFamily !== "Roboto" ? `"${st.fontFamily}", ` : ""}Inter, Roboto, sans-serif`; }
  _lines(it) {
    const st = it.text?.style || {}, pad = st.padding || 0;
    const raw = textOf(it.text).split("\n");
    this.mctx.font = this._font(st);
    const maxW = typeof it.text?.width === "number" ? it.text.width - pad * 2 : Infinity;
    const lines = [];
    for (const para of raw) {
      if (maxW === Infinity) { lines.push(para); continue; }
      let cur = "";
      for (const word of para.split(/(\s+)/)) {
        const t = cur + word;
        if (cur && this.mctx.measureText(t).width > maxW) { lines.push(cur.trimEnd()); cur = word.trimStart(); } else cur = t;
      }
      lines.push(cur);
    }
    return lines;
  }
  measureText(it) {
    const st = it.text?.style || {}, pad = st.padding || 0, fs = st.fontSize || 16, lh = fs * (st.lineHeight || 1.5);
    const lines = this._lines(it);
    this.mctx.font = this._font(st);
    const w = typeof it.text?.width === "number" ? it.text.width : Math.max(1, ...lines.map(l => this.mctx.measureText(l).width)) + pad * 2;
    const h = typeof it.text?.height === "number" ? it.text.height : lines.length * lh + pad * 2;
    return { w, h, lines, lh, pad, st };
  }
  _drawText(g, it, x0, y0, m) {
    const st = m.st;
    g.font = this._font(st);
    g.textBaseline = "middle";
    const align = st.textAlign || "LEFT";
    g.textAlign = align === "CENTER" ? "center" : align === "RIGHT" ? "right" : "left";
    const tx = align === "CENTER" ? x0 + m.w / 2 : align === "RIGHT" ? x0 + m.w - m.pad : x0 + m.pad;
    const blockH = m.lines.length * m.lh;
    const va = st.textAlignVertical || "TOP";
    let ty = va === "MIDDLE" ? y0 + (m.h - blockH) / 2 : va === "BOTTOM" ? y0 + m.h - m.pad - blockH : y0 + m.pad;
    for (const line of m.lines) {
      const cy = ty + m.lh / 2;
      if (st.strokeWidth > 0) { g.lineWidth = st.strokeWidth; g.strokeStyle = rgba(st.strokeColor, st.strokeOpacity ?? 1); g.lineJoin = "round"; g.strokeText(line, tx, cy); }
      g.fillStyle = rgba(st.fillColor || "#ffffff", st.fillOpacity ?? 1);
      g.fillText(line, tx, cy);
      ty += m.lh;
    }
  }

  // ---------- desenho dos itens ----------
  _path(g, pts, smooth) {
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    if (!smooth || pts.length < 3) { for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y); return; }
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
      g.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const l = pts[pts.length - 1]; g.lineTo(l.x, l.y);
  }
  _drawItem(g, it, gm) {
    it = this._dragged(it);
    const p = it.position, sx = it.scale?.x ?? 1, sy = it.scale?.y ?? 1;
    g.save();
    if (it.visible === false) g.globalAlpha *= gm ? 0.4 : 0;
    g.translate(p.x, p.y);
    if (it.rotation) g.rotate(it.rotation * Math.PI / 180);
    g.scale(sx, sy);
    const lw = (v) => v / Math.max(Math.abs(sx), Math.abs(sy), 0.0001);
    if (it.type === "SHAPE") {
      const s = it.style || {}, w = it.width || 0, h = it.height || 0;
      g.beginPath();
      if (it.shapeType === "CIRCLE") g.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      else if (it.shapeType === "TRIANGLE") { g.moveTo(0, 0); g.lineTo(w / 2, h); g.lineTo(-w / 2, h); g.closePath(); }
      else if (it.shapeType === "HEXAGON") { for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i; g[i ? "lineTo" : "moveTo"](Math.cos(a) * w / 2, Math.sin(a) * h / 2); } g.closePath(); }
      else g.rect(0, 0, w, h);
      if ((s.fillOpacity ?? 1) > 0) { g.fillStyle = rgba(s.fillColor, s.fillOpacity ?? 1); g.fill(); }
      if ((s.strokeWidth ?? 0) > 0 && (s.strokeOpacity ?? 1) > 0) {
        g.lineWidth = lw(s.strokeWidth); g.strokeStyle = rgba(s.strokeColor, s.strokeOpacity ?? 1);
        g.setLineDash(s.strokeDash || []); g.stroke(); g.setLineDash([]);
      }
    } else if (it.type === "IMAGE") {
      const im = this.img(it.image?.url);
      const k = this.scene.grid / (it.grid?.dpi || this.scene.grid);
      const w = (it.image?.width || 0) * k, h = (it.image?.height || 0) * k;
      const ox = (it.grid?.offset?.x || 0) * k, oy = (it.grid?.offset?.y || 0) * k;
      if (im) g.drawImage(im, -ox, -oy, w, h);
      else if (it.layer === "MAP") { g.fillStyle = "#1b181f"; g.fillRect(-ox, -oy, w, h); }
    } else if (it.type === "TEXT") {
      this._drawText(g, it, 0, 0, this.measureText(it));
    } else if (it.type === "LABEL") {
      const m = this.measureText(it), s = it.style || {}, ph = s.pointerHeight ?? 4, pw = s.pointerWidth ?? 4, r = s.cornerRadius ?? 8;
      const x0 = -m.w / 2, y0 = -m.h - ph;
      g.fillStyle = rgba(s.backgroundColor || "#3D4051", s.backgroundOpacity ?? 1);
      g.beginPath(); g.roundRect(x0, y0, m.w, m.h, r); g.fill();
      g.beginPath(); g.moveTo(-pw, -ph); g.lineTo(pw, -ph); g.lineTo(0, 0); g.closePath(); g.fill();
      this._drawText(g, it, x0, y0, m);
    } else if (it.type === "LINE" || it.type === "CURVE" || it.type === "PATH") {
      const s = it.style || {}, pts = it.points?.length ? it.points : [it.startPosition, it.endPosition].filter(Boolean);
      if (pts.length) {
        this._path(g, pts, it.type === "CURVE" && (s.tension ?? 0) > 0);
        if (s.closed) g.closePath();
        if ((s.fillOpacity ?? 0) > 0) { g.fillStyle = rgba(s.fillColor, s.fillOpacity); g.fill(); }
        g.lineCap = "round"; g.lineJoin = "round";
        g.lineWidth = lw(s.strokeWidth || 2); g.strokeStyle = rgba(s.strokeColor || "#fff", s.strokeOpacity ?? 1);
        g.setLineDash(s.strokeDash || []); g.stroke(); g.setLineDash([]);
      }
    }
    g.restore();
  }

  _drawToken(g, t, s, c) {
    const d = t.data, p = this.tokenPos(t), r = (d.size || 1) * s.grid / 2 - 2;
    g.save();
    g.globalAlpha = d.hidden ? 0.45 : 1;
    g.translate(p.x, p.y); if (d.rotation) g.rotate(d.rotation * Math.PI / 180); g.translate(-p.x, -p.y);
    g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2);
    g.fillStyle = d.color || "#8a1c1c"; g.fill();
    const ti = this.img(d.img);
    if (ti) {
      g.save(); g.beginPath(); g.arc(p.x, p.y, r - 3, 0, Math.PI * 2); g.clip();
      const k = Math.max((2 * r) / ti.naturalWidth, (2 * r) / ti.naturalHeight);
      g.drawImage(ti, p.x - ti.naturalWidth * k / 2, p.y - ti.naturalHeight * k / 2, ti.naturalWidth * k, ti.naturalHeight * k);
      g.restore();
    } else {
      g.fillStyle = "#f3ece2"; g.font = `600 ${Math.max(10, r * 0.8)}px Inter, sans-serif`;
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText((d.label || "?").slice(0, 2).toUpperCase(), p.x, p.y + 1);
    }
    const sel = this.selection.includes(t.id);
    g.lineWidth = sel ? 4 / c.z + 2 : 2;
    g.strokeStyle = sel ? "#e8c26a" : "rgba(0,0,0,.6)";
    g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.stroke();
    if (d.label && (d.showName ?? true) && !this._attachSet?.has(t.id)) {
      g.font = `500 ${Math.max(11, 12 / c.z)}px Inter, sans-serif`; g.textAlign = "center"; g.textBaseline = "top";
      const ty = p.y + r + 4;
      const tw = g.measureText(d.label).width;
      g.fillStyle = "rgba(0,0,0,.65)"; g.fillRect(p.x - tw / 2 - 4, ty - 1, tw + 8, Math.max(11, 12 / c.z) + 4);
      g.fillStyle = "#f3ece2"; g.fillText(d.label, p.x, ty + 1);
    }
    g.restore();
  }

  _drawFog(c) {
    const fogs = this.fogList();
    const draft = this.fogDraft;
    if (!fogs.length && !draft) return;
    const fg = this.fg, gm = this.app.isGM;
    fg.setTransform(1, 0, 0, 1, 0, 0);
    fg.clearRect(0, 0, this.fogCv.width, this.fogCv.height);
    fg.setTransform(this.dpr * c.z, 0, 0, this.dpr * c.z, this.dpr * c.x, this.dpr * c.y);
    for (const f of fogs) {
      const pts = f.data.pts || []; if (pts.length < 3) continue;
      fg.globalCompositeOperation = f.data.mode === "reveal" ? "destination-out" : "source-over";
      fg.fillStyle = "#050406";
      fg.beginPath(); pts.forEach((q, i) => fg[i ? "lineTo" : "moveTo"](q.x, q.y)); fg.closePath(); fg.fill();
    }
    fg.globalCompositeOperation = "source-over";
    const g = this.g;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = gm ? 0.5 : 1;
    g.drawImage(this.fogCv, 0, 0);
    g.restore();
  }

  _drawSketch(g, c, s) {
    const sk = this.sketch, o = this.app.drawOpts;
    g.save();
    if (sk && sk.down && sk.shape !== "erase") {
      g.strokeStyle = o.color; g.fillStyle = rgba(o.color, o.fill ? 0.25 : 0); g.lineWidth = o.width; g.lineCap = "round"; g.lineJoin = "round";
      const a = sk.a, b = sk.b;
      if (sk.shape === "pen") { this._path(g, sk.pts, true); g.stroke(); }
      else if (sk.shape === "line") { g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
      else if (sk.shape === "rect") { g.beginPath(); g.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); if (o.fill) g.fill(); g.stroke(); }
      else if (sk.shape === "circle") { const r = Math.hypot(b.x - a.x, b.y - a.y); g.beginPath(); g.arc(a.x, a.y, r, 0, Math.PI * 2); if (o.fill) g.fill(); g.stroke(); }
      // medida em metros (áreas de efeito)
      let label = "";
      if (sk.shape === "circle") label = `raio ${+(Math.hypot(b.x - a.x, b.y - a.y) / s.grid * s.unit).toFixed(1)} ${s.unitName}`;
      else if (sk.shape === "line") label = `${+(Math.hypot(b.x - a.x, b.y - a.y) / s.grid * s.unit).toFixed(1)} ${s.unitName}`;
      else if (sk.shape === "rect") label = `${+(Math.abs(b.x - a.x) / s.grid * s.unit).toFixed(1)} × ${+(Math.abs(b.y - a.y) / s.grid * s.unit).toFixed(1)} ${s.unitName}`;
      if (label) this._tag(g, c, label, b.x, b.y);
    }
    if (this.tool === "draw" && o.shape === "erase" && this._hover) {
      g.strokeStyle = "#ff8f8f"; g.lineWidth = 1.5 / c.z; g.beginPath(); g.arc(this._hover.x, this._hover.y, 8 / c.z, 0, Math.PI * 2); g.stroke();
    }
    g.restore();
  }
  _drawFogDraft(g, c) {
    const d = this.fogDraft; if (!d) return;
    const reveal = this.app.fogOpts.mode === "reveal";
    g.save();
    g.strokeStyle = reveal ? "#7bd389" : "#e8c26a"; g.fillStyle = reveal ? "rgba(123,211,137,.18)" : "rgba(5,4,6,.45)";
    g.lineWidth = 2 / c.z; g.setLineDash([8 / c.z, 5 / c.z]);
    g.beginPath();
    if (d.shape === "rect") { g.rect(Math.min(d.a.x, d.b.x), Math.min(d.a.y, d.b.y), Math.abs(d.b.x - d.a.x), Math.abs(d.b.y - d.a.y)); g.fill(); g.stroke(); }
    else {
      d.pts.forEach((q, i) => g[i ? "lineTo" : "moveTo"](q.x, q.y));
      if (this._hover) g.lineTo(this._hover.x, this._hover.y);
      g.stroke(); g.setLineDash([]);
      for (const [i, q] of d.pts.entries()) { g.beginPath(); g.arc(q.x, q.y, (i ? 3 : 5) / c.z, 0, Math.PI * 2); g.fillStyle = i ? "#e8c26a" : "#fff"; g.fill(); }
    }
    g.restore();
  }
  _tag(g, c, label, x, y) {
    const fs = 13 / c.z;
    g.font = `600 ${fs}px Inter, sans-serif`; g.textAlign = "left"; g.textBaseline = "middle";
    const tw = g.measureText(label).width;
    g.fillStyle = "rgba(10,8,10,.85)"; g.fillRect(x + 12 / c.z, y - fs, tw + 12 / c.z, fs * 2);
    g.fillStyle = "#e8c26a"; g.fillText(label, x + 18 / c.z, y);
  }

  _draw() {
    this.dirty = false;
    const g = this.g, s = this.scene, c = this.cam, gm = this.app.isGM;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = "#0b0a0c"; g.fillRect(0, 0, this.w, this.h);
    g.setTransform(this.dpr * c.z, 0, 0, this.dpr * c.z, this.dpr * c.x, this.dpr * c.y);

    const list = this.app.obr ? this.app.obr.renderList() : [];
    this._attachSet = new Set(list.filter(o => o.it.attachedTo).map(o => o.it.attachedTo));
    const wb = this.worldBounds();
    const hasMap = list.some(o => o.it.layer === "MAP");
    const im = this.img(s.mapUrl); // mapa antigo, antes de virar imagem selecionável
    if (im) g.drawImage(im, 0, 0, s.mapW, s.mapH);
    else if (!hasMap) { g.fillStyle = "#17151a"; g.fillRect(0, 0, s.mapW, s.mapH); }

    for (const o of list) if (o.it.layer === "MAP") this._drawItem(g, o.it, gm);

    if (s.gridOn) {
      g.strokeStyle = s.gridColor; g.globalAlpha = s.gridAlpha; g.lineWidth = 1 / c.z;
      g.beginPath();
      const gx0 = Math.floor(wb.x0 / s.grid) * s.grid, gy0 = Math.floor(wb.y0 / s.grid) * s.grid;
      for (let x = gx0; x <= wb.x1 + 0.1; x += s.grid) { if (x < wb.x0) continue; g.moveTo(x, wb.y0); g.lineTo(x, wb.y1); }
      for (let y = gy0; y <= wb.y1 + 0.1; y += s.grid) { if (y < wb.y0) continue; g.moveTo(wb.x0, y); g.lineTo(wb.x1, y); }
      g.stroke(); g.globalAlpha = 1;
    }

    for (const o of list) {
      if (o.it.layer === "MAP") continue;
      if (o.token) this._drawToken(g, o.token, s, c);
      else this._drawItem(g, o.it, gm);
    }
    this._drawSketch(g, c, s);

    // névoa por cima de tudo que está no mapa
    this._drawFog(c);
    g.setTransform(this.dpr * c.z, 0, 0, this.dpr * c.z, this.dpr * c.x, this.dpr * c.y);
    this._drawFogDraft(g, c);

    // seleção (contorno e alças)
    for (const id of this.selection) {
      const o = list.find(x => x.it.id === id);
      if (!o || o.token) continue;
      const b = this.app.obr.bounds(this._dragged(o.it));
      if (b.w > 20000) continue;
      g.strokeStyle = "#e8c26a"; g.lineWidth = 2 / c.z; g.setLineDash([6 / c.z, 4 / c.z]);
      g.strokeRect(b.x0, b.y0, b.w, b.h); g.setLineDash([]);
    }
    const hh = this._handles();
    if (hh) {
      g.save(); g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      for (const p of Object.values(hh.pts)) { g.fillStyle = "#16141a"; g.strokeStyle = "#e8c26a"; g.lineWidth = 2; g.fillRect(p.x - HANDLE / 2 - 1, p.y - HANDLE / 2 - 1, HANDLE + 2, HANDLE + 2); g.strokeRect(p.x - HANDLE / 2 - 1, p.y - HANDLE / 2 - 1, HANDLE + 2, HANDLE + 2); }
      if (this.resizing && hh.o.it.type === "IMAGE") {
        const b = this.app.obr.bounds(this._dragged(hh.o.it));
        const txt = `${+(b.w / s.grid).toFixed(1)} × ${+(b.h / s.grid).toFixed(1)} quadrados`;
        g.font = "600 12px Inter, sans-serif"; const tw = g.measureText(txt).width;
        const tx = Math.min(hh.pts.se.x + 10, this.w - tw - 22), ty = Math.min(hh.pts.se.y - 10, this.h - 30);
        g.fillStyle = "rgba(10,8,10,.85)"; g.fillRect(tx, ty, tw + 14, 22);
        g.fillStyle = "#e8c26a"; g.textBaseline = "middle"; g.textAlign = "left"; g.fillText(txt, tx + 7, ty + 11);
      }
      g.restore();
    }

    const now = performance.now();
    for (const [who, r] of this.rulers) {
      if (now - r.t > 8000) { this.rulers.delete(who); continue; }
      const cells = Math.max(Math.abs(r.b.x - r.a.x), Math.abs(r.b.y - r.a.y)) / s.grid;
      g.strokeStyle = "#e8c26a"; g.lineWidth = 3 / c.z; g.setLineDash([10 / c.z, 6 / c.z]);
      g.beginPath(); g.moveTo(r.a.x, r.a.y); g.lineTo(r.b.x, r.b.y); g.stroke(); g.setLineDash([]);
      this._tag(g, c, `${+(cells * s.unit).toFixed(1)} ${s.unitName} (${Math.round(cells)} q)` + (r.name ? ` — ${r.name}` : ""), r.b.x, r.b.y);
    }

    this.pings = this.pings.filter(p => now - p.t < 1600);
    for (const p of this.pings) {
      const k = (now - p.t) / 1600;
      g.strokeStyle = p.color || "#e8c26a"; g.globalAlpha = 1 - k; g.lineWidth = 4 / c.z;
      g.beginPath(); g.arc(p.x, p.y, (10 + k * 60) / c.z * 1.5, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 1;
    }
  }
}
