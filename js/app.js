import { Net, uid, online, serverConfigured, setLocalMode, shrinkImage } from "./net.js?v=202611281332";
import { Board, SCENE_ID, DEFAULT_SCENE } from "./board.js?v=202611281332";
import { Chat } from "./chat.js?v=202611281332";
import { ObrHost } from "./obr-host.js?v=202611281332";
import { Dock } from "./dock.js?v=202611281332";

const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const COLORS = ["#e8c26a", "#d9534f", "#5bc0de", "#7bd389", "#c38bf0", "#f0a35b", "#f07fb3", "#9fb4ff"];
const ROOM_ID = "room", ACTIVE_ID = "active";

function loadMe() {
  let me = null;
  try { me = JSON.parse(localStorage.getItem("mesa-me")); } catch {}
  if (!me?.id) me = { id: uid(12), name: "", color: COLORS[Math.floor(Math.random() * COLORS.length)] };
  return me;
}
function saveMe(me) { localStorage.setItem("mesa-me", JSON.stringify(me)); }
function loadPref(k, def) { try { return { ...def, ...JSON.parse(localStorage.getItem(k) || "{}") }; } catch { return { ...def }; } }
function savePref(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }

function parseHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  return { sala: (h.get("sala") || "").toLowerCase().replace(/[^a-z0-9-]/g, ""), mestre: h.get("mestre") || "" };
}

class App {
  constructor() {
    this.me = loadMe();
    this.presence = new Map();
    this.drawOpts = loadPref("mesa-desenho", { shape: "pen", color: "#e8c26a", width: 4, fill: false, font: 28 });
    this.fogOpts = { shape: "rect", mode: "hide" };
    this._lobby();
  }

  // ---------------- lobby ----------------
  _lobby() {
    const { sala, mestre } = parseHash();
    $("#name").value = this.me.name;
    const modeNote = () => {
      $("#mode-note").textContent = online
        ? "Online: seus amigos entram pelo link de convite."
        : "Modo local: sem servidor e sem internet. Tudo fica salvo só neste navegador, e os amigos não conseguem entrar.";
      $("#local-mode").checked = !online;
      $("#local-box").hidden = !serverConfigured;
    };
    modeNote();
    $("#local-mode").onchange = (e) => { setLocalMode(e.target.checked); $("#lobby-error").textContent = ""; $("#go-local").hidden = true; modeNote(); };
    $("#go-local").onclick = () => { setLocalMode(true); modeNote(); $("#go-local").hidden = true; $("#lobby-error").textContent = "Modo local ligado. Agora clique em Criar mesa."; };
    if (sala) { $("#join-code").value = sala; $("#join-box").classList.add("focus"); }
    const needName = () => {
      const n = $("#name").value.trim();
      if (!n) { $("#name").focus(); $("#name").classList.add("err"); return false; }
      this.me.name = n.slice(0, 24); saveMe(this.me); return true;
    };
    $("#create").onclick = async () => {
      if (!needName()) return;
      const code = uid(6), key = uid(16);
      localStorage.setItem("mesa-gm-" + code, key);
      location.hash = `sala=${code}`;
      await this.start(code, key, true);
    };
    $("#join").onclick = async () => {
      if (!needName()) return;
      const code = $("#join-code").value.trim().toLowerCase().replace(/^.*sala=/, "").replace(/[^a-z0-9-].*$/, "");
      if (!code) return $("#join-code").focus();
      if (mestre && code === sala) localStorage.setItem("mesa-gm-" + code, mestre);
      location.hash = `sala=${code}`;
      await this.start(code, localStorage.getItem("mesa-gm-" + code) || "", false);
    };
    $("#join-code").addEventListener("keydown", e => { if (e.key === "Enter") $("#join").click(); });
  }

  async start(code, gmKey, creating) {
    $("#lobby-error").textContent = "";
    $("#join").disabled = $("#create").disabled = true;
    this.room = code;
    this.net = new Net(code);
    try { await this.net.connect(); }
    catch (err) {
      $("#lobby-error").textContent = err.message;
      $("#go-local").hidden = !online;
      $("#join").disabled = $("#create").disabled = false; return;
    }

    if (creating) {
      await this.net.put({ id: ROOM_ID, kind: "room", data: { gmKey, gmName: this.me.name, created: Date.now() } });
      await this.net.put({ id: SCENE_ID, kind: "scene", data: { ...DEFAULT_SCENE, order: 1 } });
    }
    // mesas antigas guardavam a chave do mestre na cena
    const room = this.net.get(ROOM_ID) || this.net.get(SCENE_ID);
    if (!room) {
      $("#lobby-error").textContent = online ? "Mesa não encontrada. Confira o código." : "Essa mesa não existe neste navegador. No modo local, crie uma mesa nova (as mesas online ficam no servidor).";
      $("#join").disabled = $("#create").disabled = false; return;
    }
    this.gmKey = gmKey;
    this.isGM = !!gmKey && room.data.gmKey === gmKey;
    if (this.isGM) await this._migrate();

    $("#lobby").hidden = true; $("#app").hidden = false;
    document.body.classList.toggle("gm", this.isGM);
    $("#room-code").textContent = code;
    $("#role").textContent = this.isGM ? "Mestre" : "Jogador";
    $("#conn").textContent = this.net.status;
    $("#conn").className = "conn " + this.net.status;

    this._sceneSeen = this.sceneId;
    this.board = new Board($("#board"), this);
    this.obr = new ObrHost(this);
    this.dock = new Dock(this);
    this.chat = new Chat(this);
    this._wire();
    this.net.onChange((ent, id, kind) => this._changed(ent, id, kind));
    this.net.onLive((ev, p) => {
      if (ev !== "hi") return;
      const novo = !this.presence.has(p.id);
      this.presence.set(p.id, { ...p, t: Date.now() }); this._renderPresence();
      if (novo) { this.obr.partyChanged(); if (!p.reply) hi(true); }
    });
    const hi = (reply = false) => this.net.live("hi", { id: this.me.id, name: this.me.name, color: this.me.color, gm: this.isGM, conn: this.obr.conn, reply });
    hi(); setInterval(() => { hi(); this._renderPresence(); }, 8000);

    this.chat.render();
    this._renderSceneName();
    requestAnimationFrame(() => this.board.fit());
    this._renderPresence();
    this.dock.sync();
  }

  // ---------------- cenas ----------------
  scenes() { return this.net.all("scene").sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0) || (a.data.created ?? 0) - (b.data.created ?? 0)); }
  get sceneId() {
    const want = this.net.get(ACTIVE_ID)?.data.scene;
    if (want && this.net.get(want)?.kind === "scene") return want;
    return this.scenes()[0]?.id || SCENE_ID;
  }
  sceneOf(ent) { return (ent.kind === "item" ? ent.data._scene : ent.data.scene) || SCENE_ID; }
  inScene(ent) { return this.sceneOf(ent) === this.sceneId; }

  async _migrate() {
    // a chave do mestre sai da cena e vai para a sala (assim qualquer cena pode ser apagada)
    if (!this.net.get(ROOM_ID)) {
      const sc = this.net.get(SCENE_ID);
      if (sc?.data.gmKey) await this.net.put({ id: ROOM_ID, kind: "room", data: { gmKey: sc.data.gmKey, gmName: sc.data.gmName, created: sc.data.created } });
    }
    // mapa antigo (fundo fixo) vira imagem selecionável na camada de mapa
    for (const sc of this.net.all("scene")) {
      const d = sc.data;
      if (!d.mapUrl) continue;
      const g = d.grid || DEFAULT_SCENE.grid;
      const it = this._mapItem(d.mapUrl, d.mapW || 1400, d.mapH || 1000, g, { x: 0, y: 0 }, sc.id);
      await this.net.put({ id: it.id, kind: "item", data: it });
      await this.net.put({ ...sc, data: { ...d, mapUrl: "" } });
    }
  }
  _mapItem(url, w, h, dpi, pos, sceneId, name = "Mapa") {
    const now = new Date().toISOString();
    return {
      id: uid(14), type: "IMAGE", name, visible: true, locked: false, layer: "MAP",
      position: pos, rotation: 0, scale: { x: 1, y: 1 }, zIndex: Date.now(),
      createdUserId: this.me.id, lastModified: now, lastModifiedUserId: this.me.id, metadata: {},
      image: { width: w, height: h, mime: "image/webp", url }, grid: { dpi, offset: { x: 0, y: 0 } },
      text: { richText: [{ type: "paragraph", children: [{ text: "" }] }], plainText: "", style: {}, type: "PLAIN", width: "AUTO", height: "AUTO" }, textItemType: "LABEL",
      _scene: sceneId,
    };
  }

  async switchScene(id) {
    if (!this.isGM || id === this.sceneId) return;
    await this.net.put({ id: ACTIVE_ID, kind: "active", data: { scene: id } });
  }
  _onSceneSwitch() {
    this.board.select(null);
    this.board.fogDraft = null; this.board.sketch = null;
    this.obr.sceneChanged();
    this._renderSceneName(); this._renderScenePanel(); this.renderScenes();
    requestAnimationFrame(() => this.board.fit());
  }
  async newScene() {
    const n = this.scenes().length + 1;
    const ent = await this.net.put({ kind: "scene", data: { ...DEFAULT_SCENE, name: `Cena ${n}`, order: Date.now(), created: Date.now() } });
    await this.switchScene(ent.id);
  }
  async duplicateScene(id) {
    const src = this.net.get(id); if (!src) return;
    const nova = await this.net.put({ kind: "scene", data: { ...src.data, name: `${src.data.name || "Cena"} (cópia)`, order: (src.data.order ?? 0) + 0.5, created: Date.now() } });
    const map = new Map();
    const kids = [...this.net.all("token"), ...this.net.all("item"), ...this.net.all("fog")].filter(e => this.sceneOf(e) === id);
    for (const e of kids) map.set(e.id, uid(14));
    for (const e of kids) {
      const data = structuredClone(e.data);
      if (e.kind === "item") { data.id = map.get(e.id); data._scene = nova.id; if (data.attachedTo && map.has(data.attachedTo)) data.attachedTo = map.get(data.attachedTo); }
      else data.scene = nova.id;
      await this.net.put({ id: map.get(e.id), kind: e.kind, data });
    }
    const meta = this.net.get(this.obr.sceneMetaId(id));
    if (meta) await this.net.put({ id: this.obr.sceneMetaId(nova.id), kind: "meta", data: structuredClone(meta.data) });
    this.toast("Cena duplicada.");
  }
  async deleteScene(id) {
    const list = this.scenes();
    if (list.length <= 1) return this.toast("A mesa precisa de pelo menos uma cena.");
    const sc = this.net.get(id);
    if (!confirm(`Apagar a cena "${sc?.data.name || "Cena"}" com tudo o que tem nela?`)) return;
    if (id === this.sceneId) await this.switchScene(list.find(s => s.id !== id).id);
    for (const e of [...this.net.all("token"), ...this.net.all("item"), ...this.net.all("fog")]) if (this.sceneOf(e) === id) await this.net.del(e.id);
    if (this.net.get(this.obr.sceneMetaId(id))) await this.net.del(this.obr.sceneMetaId(id));
    await this.net.del(id);
  }
  async moveScene(id, dir) {
    const list = this.scenes(); const i = list.findIndex(s => s.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    for (const [k, s] of list.entries()) if (s.data.order !== k + 1) await this.net.put({ ...s, data: { ...s.data, order: k + 1 } });
  }
  _renderSceneName() { $("#scene-name").textContent = this.board.scene.name || "Cena"; }
  renderScenes() {
    const box = $("#scenes-list"); if (!box || $("#scenes-panel").hidden) return;
    const cur = this.sceneId, list = this.scenes();
    box.innerHTML = list.map((s, i) => {
      const n = [...this.net.all("token"), ...this.net.all("item")].filter(e => this.sceneOf(e) === s.id && (e.kind === "token" || e.data.layer === "MAP")).length;
      return `<div class="scene-row${s.id === cur ? " on" : ""}" data-id="${esc(s.id)}">
        <input class="scene-nm" value="${esc(s.data.name || "Cena")}" data-rename="${esc(s.id)}" aria-label="Nome da cena">
        <span class="scene-info">${s.id === cur ? "aberta" : n ? `${n} ${n === 1 ? "item" : "itens"}` : "vazia"}</span>
        <div class="scene-act">
          ${s.id === cur ? "" : `<button class="mini" data-open="${esc(s.id)}">Abrir</button>`}
          <button class="mini ghost" data-up="${esc(s.id)}" title="Subir" ${i ? "" : "disabled"}>↑</button>
          <button class="mini ghost" data-dup="${esc(s.id)}" title="Duplicar">⧉</button>
          <button class="mini ghost danger" data-del="${esc(s.id)}" title="Apagar" ${list.length > 1 ? "" : "disabled"}>✕</button>
        </div></div>`;
    }).join("");
    box.querySelectorAll("[data-open]").forEach(b => b.onclick = () => this.switchScene(b.dataset.open));
    box.querySelectorAll("[data-dup]").forEach(b => b.onclick = () => this.duplicateScene(b.dataset.dup));
    box.querySelectorAll("[data-del]").forEach(b => b.onclick = () => this.deleteScene(b.dataset.del));
    box.querySelectorAll("[data-up]").forEach(b => b.onclick = () => this.moveScene(b.dataset.up, -1));
    box.querySelectorAll("[data-rename]").forEach(inp => {
      const save = () => { const s = this.net.get(inp.dataset.rename); const v = inp.value.trim().slice(0, 40); if (s && v && v !== s.data.name) this.net.put({ ...s, data: { ...s.data, name: v } }); };
      inp.addEventListener("change", save);
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") inp.blur(); });
    });
  }

  _changed(ent, id, kind) {
    if (id === ACTIVE_ID || (kind === "scene" && this.sceneId !== this._sceneSeen)) {
      if (this.sceneId !== this._sceneSeen) { this._sceneSeen = this.sceneId; this._onSceneSwitch(); }
    }
    if (kind === "token") { this.board.tokenSaved(id); if (id === this.board.selected) this.onSelect(ent ? id : null); if (!ent) this.obr.onTokenDeleted(id); }
    if (kind === "item") { this.board.invalidate(); if (id === this.board.selected) this.onSelect(ent ? id : null); if (!ent && this.board.selection.includes(id)) this.board.select(null); }
    if (kind === "fog") this.board.invalidate();
    if (kind === "scene") { this.board.invalidate(); this._renderScenePanel(); this._renderSceneName(); this.renderScenes(); }
    if (kind === "token" || kind === "item") { clearTimeout(this._scT2); this._scT2 = setTimeout(() => this.renderScenes(), 300); }
    if (kind === "msg") { cancelAnimationFrame(this._chatRaf); this._chatRaf = requestAnimationFrame(() => this.chat.render()); }
  }

  _renderPresence() {
    const now = Date.now();
    let gone = false;
    for (const [id, p] of this.presence) if (now - p.t > 25000) { this.presence.delete(id); gone = true; }
    if (gone) this.obr?.partyChanged();
    const all = [{ ...this.me, gm: this.isGM }, ...[...this.presence.values()].filter(p => p.id !== this.me.id)];
    $("#people").innerHTML = all.map(p => `<span class="person" title="${esc(p.name)}${p.gm ? " (mestre)" : ""}" style="--c:${esc(p.color)}">${esc((p.name || "?").slice(0, 1).toUpperCase())}${p.gm ? "<i>★</i>" : ""}</span>`).join("");
  }

  // ---------------- interface ----------------
  _wire() {
    document.querySelectorAll("[data-tool]").forEach(b => b.onclick = () => this.setTool(b.dataset.tool));
    $("#fit").onclick = () => this.board.fit();
    $("#invite").onclick = () => this._copy(`${location.origin}${location.pathname}#sala=${this.room}`, "Convite copiado! Mande para os jogadores.");
    $("#gm-link").onclick = () => this._copy(`${location.origin}${location.pathname}#sala=${this.room}&mestre=${this.gmKey}`, "Link de mestre copiado. Não compartilhe com jogadores!");
    $("#add-token").onclick = () => this.addToken({});
    $("#map-file").onchange = (e) => this._uploadMap(e.target.files[0]);
    // painéis flutuantes: um de cada vez à esquerda, sempre na frente das janelas das extensões
    const panels = ["#scene-panel", "#ext-panel", "#scenes-panel"];
    const toggle = (id, after) => {
      const el = $(id), open = el.hidden;
      for (const p of panels) $(p).hidden = true;
      el.hidden = !open;
      if (open) { el.style.zIndex = String(++this.dock.z); after?.(); }
    };
    $("#scene-btn").onclick = () => toggle("#scene-panel", () => this._renderScenePanel());
    $("#ext-btn").onclick = () => toggle("#ext-panel", () => this.renderExtManager());
    $("#scenes-btn").onclick = () => toggle("#scenes-panel", () => this.renderScenes());
    $("#scene-name").onclick = () => { if (this.isGM) $("#scenes-btn").click(); };
    for (const id of [...panels, "#tok-panel", "#item-panel"]) $(id).addEventListener("pointerdown", () => { $(id).style.zIndex = String(++this.dock.z); });
    document.querySelectorAll("[data-close-panel]").forEach(b => b.onclick = () => { b.closest(".float").hidden = true; });
    $("#new-scene").onclick = () => this.newScene();
    $("#scene-panel").addEventListener("input", (e) => this._sceneInput(e));
    $("#tok-panel").addEventListener("input", (e) => this._tokInput(e));
    $("#tok-panel").addEventListener("click", (e) => this._tokClick(e));
    $("#tok-file").onchange = (e) => this._tokImage(e.target.files[0]);
    $("#item-panel").addEventListener("input", (e) => this._itemInput(e));
    $("#item-panel").addEventListener("change", (e) => this._itemChange(e));
    $("#item-panel").addEventListener("click", (e) => this._itemClick(e));
    $("#leave").onclick = () => { location.hash = ""; location.reload(); };
    $("#me-name").textContent = this.me.name;
    $("#ext-add").onclick = () => this.addExtension();
    $("#ext-url").addEventListener("keydown", (e) => { if (e.key === "Enter") this.addExtension(); });
    this._wireToolBars();
    document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#ctx-menu")) this.hideMenu(); });
  }

  _wireToolBars() {
    const db = $("#draw-bar"), fb = $("#fog-bar");
    const syncDraw = () => {
      const o = this.drawOpts;
      db.querySelectorAll("[data-shape]").forEach(b => b.classList.toggle("on", b.dataset.shape === o.shape));
      db.querySelector("[data-o=color]").value = o.color;
      db.querySelector("[data-o=width]").value = o.width;
      db.querySelector("[data-o=fill]").checked = o.fill;
      db.querySelector("[data-o=font]").value = o.font;
      db.querySelector(".opt-fill").hidden = !["rect", "circle"].includes(o.shape);
      db.querySelector(".opt-font").hidden = o.shape !== "text";
      db.querySelector(".opt-width").hidden = ["text", "erase"].includes(o.shape);
      savePref("mesa-desenho", o);
      this.board.invalidate();
    };
    db.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.shape) { this.drawOpts.shape = b.dataset.shape; syncDraw(); }
      if (b.hasAttribute("data-clear-mine")) this._clearDrawings(false);
      if (b.hasAttribute("data-clear-all")) this._clearDrawings(true);
    });
    db.addEventListener("input", (e) => {
      const k = e.target.dataset.o; if (!k) return;
      this.drawOpts[k] = e.target.type === "checkbox" ? e.target.checked : e.target.type === "range" || e.target.type === "number" ? Number(e.target.value) : e.target.value;
      syncDraw();
    });
    syncDraw();
    const syncFog = () => {
      fb.querySelectorAll("[data-fshape]").forEach(b => b.classList.toggle("on", b.dataset.fshape === this.fogOpts.shape));
      fb.querySelectorAll("[data-fmode]").forEach(b => b.classList.toggle("on", b.dataset.fmode === this.fogOpts.mode));
      fb.querySelector(".fog-tip").textContent = this.fogOpts.shape === "poly" ? "Clique para marcar os cantos; feche clicando no primeiro ponto, com duplo clique ou Enter." : "Arraste para marcar a área.";
      this.board.fogDraft = null; this.board.invalidate();
    };
    fb.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.fshape) { this.fogOpts.shape = b.dataset.fshape; syncFog(); }
      if (b.dataset.fmode) { this.fogOpts.mode = b.dataset.fmode; syncFog(); }
      if (b.hasAttribute("data-fog-all")) this._fogAll();
      if (b.hasAttribute("data-fog-undo")) { const l = this.board.fogList(); if (l.length) this.net.del(l[l.length - 1].id); }
      if (b.hasAttribute("data-fog-clear")) { if (confirm("Tirar toda a névoa desta cena?")) for (const f of this.board.fogList()) this.net.del(f.id); }
    });
    syncFog();
  }
  _fogAll() {
    const w = this.board.worldBounds(), pad = 2000;
    this.board.addFog([{ x: w.x0 - pad, y: w.y0 - pad }, { x: w.x1 + pad, y: w.y0 - pad }, { x: w.x1 + pad, y: w.y1 + pad }, { x: w.x0 - pad, y: w.y1 + pad }], "hide");
    this.toast("Cena coberta. Agora use Revelar para abrir as áreas.");
    this.fogOpts.mode = "reveal";
    $("#fog-bar").querySelectorAll("[data-fmode]").forEach(b => b.classList.toggle("on", b.dataset.fmode === "reveal"));
  }
  _clearDrawings(all) {
    const ids = this.obr.sceneItems().filter(i => (i.layer === "DRAWING" || (i.layer === "TEXT" && i.type === "TEXT")) && this.net.get(i.id)?.kind === "item" && (all ? this.isGM : i.createdUserId === this.me.id)).map(i => i.id);
    if (!ids.length) return this.toast("Nenhum desenho para apagar.");
    if (!confirm(all ? `Apagar todos os ${ids.length} desenhos desta cena?` : `Apagar seus ${ids.length} desenhos desta cena?`)) return;
    this.obr.deleteItems(ids, false);
  }

  setTool(t) {
    if (t === "fog" && !this.isGM) return;
    this.board.tool = t;
    this.board.fogDraft = null; this.board.sketch = null;
    document.querySelectorAll("[data-tool]").forEach(b => b.classList.toggle("on", b.dataset.tool === t));
    $("#board").style.cursor = t === "move" ? "" : "crosshair";
    $("#draw-bar").hidden = t !== "draw";
    $("#fog-bar").hidden = t !== "fog";
    if (t !== "move") this.board.select(null);
    this.board.invalidate();
  }

  toast(msg) {
    const el = $("#toast"); el.textContent = msg; el.classList.add("show");
    clearTimeout(this._toast); this._toast = setTimeout(() => el.classList.remove("show"), 2600);
  }
  async _copy(text, msg) {
    try { await navigator.clipboard.writeText(text); this.toast(msg); } catch { prompt("Copie o link:", text); }
  }

  // ------------- avisos (inclusive das extensões) -------------
  notify(msg, variant = "DEFAULT", id = "") {
    const box = $("#notes");
    const el = document.createElement("div");
    el.className = "note-item " + String(variant || "DEFAULT").toLowerCase();
    el.dataset.id = id; el.textContent = String(msg ?? "");
    el.onclick = () => el.remove();
    box.appendChild(el);
    while (box.children.length > 5) box.firstChild.remove();
    setTimeout(() => el.remove(), variant === "ERROR" ? 9000 : 5500);
  }
  closeNotify(id) { $(`#notes [data-id="${CSS.escape(id)}"]`)?.remove(); }

  // ------------- menu de clique direito -------------
  showMenu(x, y, o) {
    const menu = $("#ctx-menu");
    const items = this.board.selection.map(id => this.obr.findAny(id)).filter(Boolean);
    const entries = o.local ? [] : this.obr.menusFor(items);
    const own = [];
    if (this.isGM && !o.local) own.push({ label: o.it.locked ? "Destravar" : "Travar", run: () => this.obr.updateItems([{ id: o.it.id, type: o.it.type, locked: !o.it.locked }], false) });
    if (this.isGM && !o.local) own.push({ label: o.it.visible === false ? "Mostrar aos jogadores" : "Esconder dos jogadores", run: () => this.obr.updateItems([{ id: o.it.id, type: o.it.type, visible: o.it.visible === false }], false) });
    if (this.board.canDelete(o)) own.push({ label: "Apagar", danger: true, run: () => this.deleteSelected() });
    if (!entries.length && !own.length) return;
    menu.innerHTML = "";
    for (const en of entries) {
      const b = document.createElement("button");
      b.innerHTML = `${en.icon.icon ? `<img src="${esc(en.icon.icon)}" alt="">` : ""}<span></span>`;
      b.querySelector("span").textContent = en.icon.label;
      b.onclick = () => { this.hideMenu(); this.obr.clickMenu(en, items); };
      menu.appendChild(b);
    }
    if (entries.length && own.length) menu.appendChild(document.createElement("hr"));
    for (const en of own) {
      const b = document.createElement("button"); b.textContent = en.label; if (en.danger) b.className = "danger";
      b.onclick = () => { this.hideMenu(); en.run(); };
      menu.appendChild(b);
    }
    menu.hidden = false;
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.min(x, innerWidth - r.width - 6) + "px";
    menu.style.top = Math.min(y, innerHeight - r.height - 6) + "px";
  }
  hideMenu() { const m = $("#ctx-menu"); if (m) m.hidden = true; }

  deleteSelected() {
    const list = this.obr.renderList();
    for (const id of [...this.board.selection]) {
      const o = list.find(x => x.it.id === id);
      if (!o || !this.board.canDelete(o)) continue;
      if (o.token) { this.net.del(id); this.obr.onTokenDeleted(id); }
      else this.obr.deleteItems([id], false);
    }
    this.board.select(null);
  }

  // ------------- gerenciador de extensões (mestre) -------------
  renderExtManager() {
    const box = $("#ext-list"); if (!box || $("#ext-panel").hidden) return;
    const list = this.dock.list();
    box.innerHTML = list.map((x, i) => {
      const inf = this.dock.info(x.url) || (this.dock.peek(x.url), null);
      const nome = inf?.name || x.url.replace(/^https?:\/\//, "").replace(/\/manifest\.json.*$/, "");
      const erro = inf?.error;
      return `<div class="ext-row${x.on ? "" : " off"}${erro ? " err" : ""}" title="${esc(x.url)}">
        ${inf?.icon ? `<img src="${esc(inf.icon)}" alt="">` : "<span class='dot'></span>"}
        <div class="ext-txt"><b>${esc(nome)}</b><small>${esc(erro ? erro : inf?.description || "")}</small></div>
        <label class="sw" title="Ligada nesta mesa"><input type="checkbox" data-on="${i}" ${x.on ? "checked" : ""}><span>Na mesa</span></label>
        <label class="sw" title="Os jogadores veem o botão desta extensão"><input type="checkbox" data-pl="${i}" ${x.players ? "checked" : ""} ${x.on ? "" : "disabled"}><span>Jogadores</span></label>
        <div class="ext-ord"><button class="mini ghost" data-up="${i}" title="Subir" ${i ? "" : "disabled"}>↑</button>${this.dock.isCatalog(x.url) ? "" : `<button class="mini ghost danger" data-rm="${i}" title="Remover da lista">✕</button>`}</div>
      </div>`;
    }).join("");
    const save = (fn) => { const l = this.dock.list(); fn(l); this.dock.saveList(l); };
    box.querySelectorAll("[data-on]").forEach(c => c.onchange = () => save(l => { l[+c.dataset.on].on = c.checked; }));
    box.querySelectorAll("[data-pl]").forEach(c => c.onchange = () => save(l => { l[+c.dataset.pl].players = c.checked; }));
    box.querySelectorAll("[data-rm]").forEach(b => b.onclick = () => save(l => { l.splice(+b.dataset.rm, 1); }));
    box.querySelectorAll("[data-up]").forEach(b => b.onclick = () => save(l => { const i = +b.dataset.up; [l[i - 1], l[i]] = [l[i], l[i - 1]]; }));
  }
  addExtension() {
    let url = $("#ext-url").value.trim(); if (!url) return;
    if (!/^https?:\/\//.test(url)) url = "https://" + url;
    if (!/manifest\.json(\?.*)?$/.test(url)) url = url.replace(/\/?$/, "/manifest.json");
    const list = this.dock.list();
    if (!list.some(x => x.url === url)) this.dock.saveList([...list, { url, on: true, players: true }]);
    $("#ext-url").value = "";
  }

  async addToken(opts) {
    const s = this.board.scene;
    const c = this.board.toWorld(this.board.w / 2, this.board.h / 2);
    const wb = this.board.worldBounds();
    let p = this.board.snap(Math.min(Math.max(c.x, wb.x0), wb.x1), Math.min(Math.max(c.y, wb.y0), wb.y1), 1);
    const mine = this.net.all("token").filter(t => this.inScene(t));
    const taken = (q) => mine.some(t => Math.abs(t.data.x - q.x) < 1 && Math.abs(t.data.y - q.y) < 1);
    for (let ring = 1, base = p; taken(p) && ring < 12; ring++) {
      const cand = [];
      for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++)
        if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) cand.push({ x: base.x + dx * s.grid, y: base.y + dy * s.grid });
      const free = cand.find(q => !taken(q) && q.x > wb.x0 && q.y > wb.y0 && q.x < wb.x1 && q.y < wb.y1);
      if (free) p = free;
    }
    const ent = await this.net.put({ kind: "token", data: { x: p.x, y: p.y, size: 1, color: "#8a1c1c", label: `Token ${mine.length + 1}`, owner: this.isGM ? "" : this.me.id, hidden: false, z: Date.now(), scene: this.sceneId, ...opts } });
    this.setTool("move");
    this.board.select(ent.id);
  }

  async _uploadMap(file) {
    if (!file) return;
    try {
      this.toast("Enviando mapa…");
      const blob = await shrinkImage(file, 4096, 0.88);
      const bmp = await createImageBitmap(blob);
      const url = await this.net.uploadImage(blob);
      const b = this.board, s = b.scene;
      // primeiro mapa da cena fica no canto (0,0); os seguintes, no centro da tela
      let pos = { x: 0, y: 0 };
      if (b.mapItems().length) { const c = b.toWorld(b.w / 2, b.h / 2); pos = { x: Math.round((c.x - bmp.width / 2) / s.grid) * s.grid, y: Math.round((c.y - bmp.height / 2) / s.grid) * s.grid }; }
      const it = this._mapItem(url, bmp.width, bmp.height, s.grid, pos, this.sceneId, file.name.replace(/\.[^.]+$/, "").slice(0, 40) || "Mapa");
      delete it._scene;
      await this.obr.addItems([it], false);
      this.setTool("move");
      b.fit(); b.select(it.id);
      this.toast("Mapa na cena. Arraste os cantos para ajustar ao grid.");
    } catch (err) { this.toast(err.message); }
    $("#map-file").value = "";
  }

  _renderScenePanel() {
    if ($("#scene-panel").hidden) return;
    const s = this.board.scene;
    $("#scene-panel-title").textContent = `Grid — ${s.name || "Cena"}`;
    for (const el of $("#scene-panel").querySelectorAll("[data-k]")) {
      if (document.activeElement === el) continue;
      const v = s[el.dataset.k];
      if (el.type === "checkbox") el.checked = !!v; else el.value = v;
    }
  }
  _sceneInput(e) {
    const el = e.target, k = el.dataset.k; if (!k) return;
    let v = el.type === "checkbox" ? el.checked : el.type === "number" || el.type === "range" ? Number(el.value) : el.value;
    if (k === "grid" && (!v || v < 10)) return;
    const id = this.sceneId, sc = this.net.get(id);
    clearTimeout(this._scT);
    this._scPending = { ...(this._scPending || sc.data), [k]: v };
    this.board.invalidate();
    this._scT = setTimeout(() => { const d = this._scPending; this._scPending = null; const cur = this.net.get(id); if (cur) this.net.put({ ...cur, data: d }); }, 250);
  }

  // ------------- painel do item selecionado -------------
  canEditToken(t) { return this.isGM || t.data.owner === this.me.id; }
  onSelect(id) {
    const tp = $("#tok-panel"), ip = $("#item-panel");
    const ent = id && this.net.get(id);
    if (ent?.kind === "token" && this.canEditToken(ent)) {
      ip.hidden = true;
      if (tp.hidden) tp.style.zIndex = String(++this.dock.z);
      tp.hidden = false;
      const d = ent.data;
      tp.querySelector("[data-k=label]").value = d.label || "";
      tp.querySelector("[data-k=color]").value = d.color || "#8a1c1c";
      tp.querySelector("[data-k=size]").value = d.size || 1;
      tp.querySelector("[data-k=hidden]").checked = !!d.hidden;
      return;
    }
    tp.hidden = true;
    const o = id && this.board.selectedObj();
    if (!o || o.token || o.local || !(this.isGM || this.board.isMine(o.it))) { ip.hidden = true; return; }
    if (ip.hidden) ip.style.zIndex = String(++this.dock.z);
    ip.hidden = false;
    const it = o.it, g = this.board.scene.grid, b = this.obr.bounds(it);
    const kind = it.layer === "MAP" ? "Imagem do mapa" : it.layer === "DRAWING" ? "Desenho" : it.type === "TEXT" ? "Texto" : "Item";
    ip.querySelector("h4").textContent = kind;
    ip.querySelector("[data-i=name]").value = it.name || "";
    ip.querySelector("[data-i=locked]").checked = !!it.locked;
    ip.querySelector("[data-i=visible]").checked = it.visible === false;
    const isImg = it.type === "IMAGE";
    ip.querySelector(".size-row").hidden = !isImg;
    ip.querySelector("[data-snap]").hidden = !isImg;
    if (isImg && !ip.contains(document.activeElement)) {
      ip.querySelector("[data-i=wq]").value = +(b.w / g).toFixed(2);
      ip.querySelector("[data-i=hq]").value = +(b.h / g).toFixed(2);
    }
    ip.querySelector(".gm-row").hidden = !this.isGM;
  }
  _selItem() { const o = this.board.selectedObj(); return o && !o.token && !o.local ? o.it : null; }
  _itemInput(e) {
    const it = this._selItem(); if (!it) return;
    const k = e.target.dataset.i;
    if (k === "name") { clearTimeout(this._inT); const v = e.target.value; this._inT = setTimeout(() => this.obr.updateItems([{ id: it.id, type: it.type, name: v }], false), 300); }
  }
  _itemChange(e) {
    const it = this._selItem(); if (!it) return;
    const k = e.target.dataset.i;
    if (k === "locked") this.obr.updateItems([{ id: it.id, type: it.type, locked: e.target.checked }], false);
    if (k === "visible") this.obr.updateItems([{ id: it.id, type: it.type, visible: !e.target.checked }], false);
    if (k === "wq" || k === "hq") {
      const g = this.board.scene.grid, b = this.obr.bounds(it);
      const base = this.obr.bounds({ ...it, scale: { x: 1, y: 1 } });
      const keep = $("#item-panel [data-i=keep]").checked;
      let w = Number($("#item-panel [data-i=wq]").value) * g, h = Number($("#item-panel [data-i=hq]").value) * g;
      if (!(w > 0) || !(h > 0)) return;
      if (keep) { if (k === "wq") h = w * b.h / b.w; else w = h * b.w / b.h; }
      const scale = { x: w / base.w, y: h / base.h };
      const b2 = this.obr.bounds({ ...it, scale });
      this.obr.updateItems([{ id: it.id, type: it.type, scale, position: { x: it.position.x + b.x0 - b2.x0, y: it.position.y + b.y0 - b2.y0 } }], false);
    }
  }
  _itemClick(e) {
    const btn = e.target.closest("button"); if (!btn) return;
    const it = this._selItem(); if (!it) return;
    const same = this.obr.sceneItems().filter(i => i.layer === it.layer && i.id !== it.id).map(i => i.zIndex || 0);
    if (btn.hasAttribute("data-front")) this.obr.updateItems([{ id: it.id, type: it.type, zIndex: Math.max(0, ...same) + 1 }], false);
    if (btn.hasAttribute("data-back")) this.obr.updateItems([{ id: it.id, type: it.type, zIndex: Math.min(0, ...same) - 1 }], false);
    if (btn.hasAttribute("data-del")) this.deleteSelected();
    if (btn.hasAttribute("data-snap")) {
      const g = this.board.scene.grid, b = this.obr.bounds(it);
      const dx = Math.round(b.x0 / g) * g - b.x0, dy = Math.round(b.y0 / g) * g - b.y0;
      this.obr.updateItems([{ id: it.id, type: it.type, position: { x: it.position.x + dx, y: it.position.y + dy } }], false);
    }
    if (btn.hasAttribute("data-fitview")) { const b = this.obr.bounds(it); this.board.fitBounds({ min: { x: b.x0, y: b.y0 }, max: { x: b.x0 + b.w, y: b.y0 + b.h } }); }
  }

  _tokPut(patch) {
    const t = this.net.get(this.board.selected); if (!t) return;
    this.net.put({ ...t, data: { ...t.data, ...patch } });
  }
  _tokInput(e) {
    const el = e.target, k = el.dataset.k; if (!k) return;
    const v = el.type === "checkbox" ? el.checked : k === "size" ? Number(el.value) : el.value;
    clearTimeout(this._tkT);
    this._tkT = setTimeout(() => this._tokPut({ [k]: v }), el.type === "text" ? 300 : 0);
  }
  _tokClick(e) {
    const b = e.target.closest("button"); if (!b) return;
    const t = this.net.get(this.board.selected); if (!t) return;
    if (b.hasAttribute("data-front")) this._tokPut({ z: Date.now() });
    if (b.hasAttribute("data-back")) this._tokPut({ z: -Date.now() });
    if (b.hasAttribute("data-del")) { this.net.del(t.id); this.obr.onTokenDeleted(t.id); this.board.select(null); }
    if (b.hasAttribute("data-clear-img")) this._tokPut({ img: "" });
  }
  async _tokImage(file) {
    if (!file) return;
    try { const blob = await shrinkImage(file, 400, 0.9); this._tokPut({ img: await this.net.uploadImage(blob) }); }
    catch (err) { this.toast(err.message); }
    $("#tok-file").value = "";
  }
}

window.app = new App();
