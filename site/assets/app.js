const $ = (s) => document.querySelector(s), D = window.RECON, root = document.documentElement, still = matchMedia("(prefers-reduced-motion: reduce)").matches, isDark = () => root.dataset.theme === "dark", wait = (ms) => new Promise((r) => setTimeout(r, still ? 0 : ms)), inr = (p) => `₹${(p / 100).toLocaleString("en-IN")}`, num = (n) => n.toLocaleString("en-US");
const themed = [], seen = new Map(), eye = new IntersectionObserver((es) => es.forEach((e) => seen.get(e.target)?.(e.isIntersecting)), { threshold: 0.15 }), watch = (el, fn) => { seen.set(el, fn); eye.observe(el); };
$("#theme").onclick = () => { root.dataset.theme = isDark() ? "light" : "dark"; localStorage.setItem("zip-theme", root.dataset.theme); themed.forEach((f) => f()); };

/* ---------- the zip: one example day through the engine's six passes ---------- */
{
  const L = Object.fromEntries(D.board.ledger.map((x) => [x.id, x])), B = Object.fromEntries(D.board.credits.map((x) => [x.id, x])), sure = (id) => { for (const s of D.board.steps) for (const l of s.links) if (l.ledger === id) return (l.probability * 100).toFixed(1); };
  // ledger and bank rows that belong together, in the order the engine links them
  const SLOTS = [
    { up: ["L1"], down: ["B1"], head: "Same bank number", text: "The bank replaced the reference, but its own 12-digit number, the UTR, is the same on both sides." },
    { up: ["L2"], down: ["B2"], head: "Same reference, same amount", text: "The bank had stuck “UPI/” on the front. The engine takes that off first. This one was refunded later, and the refund gets paired up too." },
    { up: ["L3"], down: ["B3", "B4"], head: "Two parts make a whole", text: `${inr(B.B3.gross)} and ${inr(B.B4.gross)} came in separately and add up to the ${inr(L.L3.gross)} order.` },
    { up: ["L4"], down: ["B5"], head: `${inr(L.L4.gross - B.B5.gross)} short`, text: "The reference is right and the amount isn’t. They are matched, and the gap goes on the report." },
    { up: ["L5"], down: ["B6"], pass: 5 }, { up: ["L6"], down: ["B7"], head: "Nearly the same reference", text: `The bank cut one to 12 characters and swapped two in the other. The model is ${sure("L5")}% and ${sure("L6")}% sure.` },
    { up: ["L7", "L8", "L9"], down: ["B8"], head: "Three payments in one payout", text: `${inr(L.L7.gross)} + ${inr(L.L8.gross)} + ${inr(L.L9.gross)} = ${inr(B.B8.gross)}. No other set of open payments adds up to it.` },
    { up: ["L11", "L12"], down: ["B9"], tie: true, head: "It’s stuck", text: `The bank’s ${B.B9.reference.slice(0, 7)}… is one letter away from both of these, and all are ${inr(B.B9.gross)}. The engine won’t guess, so you decide.` },
    { up: ["L10"], down: [] }, { up: [], down: ["B10"] },
  ];
  const hero = $(".hero"), canvas = $("#zip"), pull = $("#pull"), go = $("#go"), choice = $("#choice"), box = $("#tags"), head = $("#t-head"), text = $("#t-text"), first = [head.textContent, text.textContent]; let z = null, unit = 90, held = false, playing = 0, picked = null, shown = -1, limit = 0;
  for (const s of SLOTS) { const k = Math.max(s.up.length, s.down.length); s.k = k; s.tags = [...s.up.map((id, i) => [id, 1, i, s.up.length]), ...s.down.map((id, i) => [id, -1, i, s.down.length])].map(([id, dir, i, n]) => { const r = dir > 0 ? L[id] : B[id], e = document.createElement(s.tie && dir > 0 ? "button" : "div"); e.innerHTML = `${inr(r.gross)}<small${r.reference.length > 18 ? ' class="long"' : ""}>${r.reference}</small>`; if (s.tie && dir > 0) { e.tabIndex = -1; e.onclick = () => choose(id); } box.append(e); return { id, e, dir, off: (i - (n - 1) / 2) * (k / n), drop: 0, aim: 0 }; }); }
  for (const t of SLOTS[7].tags) if (t.dir > 0) { const b = document.createElement("button"), on = (v) => () => t.e.classList.toggle("hot", v); b.className = "btn"; b.textContent = `It’s ${L[t.id].reference.slice(0, 7)}…`; b.onclick = () => { choose(t.id); go.focus({ preventScroll: true }); }; b.onpointerenter = b.onfocus = on(true); b.onpointerleave = b.onblur = on(false); choice.append(b); }
  const total = SLOTS.reduce((t, s) => t + s.k, 0), TIE = 7, END = 8;
  function fit() {
    hero.style.minHeight = "";
    const w = hero.clientWidth, slim = w < 900, margin = slim ? 40 : w * 0.05; unit = slim ? 92 : Math.max(86, (w - margin * 2 + 10) / total); let a = margin; for (const s of SLOTS) { s.a = a; s.end = a + s.k * unit; s.mid = (a + s.end) / 2; a = s.end; }
    // room for the intro above the tags and the caption below them, whatever the window size
    const say = $(".say"), told = $(".told"), gap = slim ? 37 : Math.min(54, hero.clientHeight * 0.062), low = gap + 106 + told.offsetHeight + parseFloat(getComputedStyle(told).bottom), top = say.offsetTop + say.offsetHeight + (w < 600 ? 138 : slim ? 148 : 170), h = Math.max(hero.clientHeight, Math.ceil(top + low)), y = Math.max(top, Math.min(h * (slim ? 0.53 : 0.575), h - low)), was = z.stop ?? 0; box.style.setProperty("--w", `${Math.min(unit - 8, 118)}px`); z.size(w, h, y, a + margin + (slim ? 40 : 0), gap); hero.style.minHeight = `${h}px`; hero.style.background = "none";
    $(".side.a").style.top = `${y - 236}px`; set(was, true);
  }
  const rest = (n) => (n === 0 ? SLOTS[0].a - 14 : SLOTS[n - 1].end - 4), next = (n) => (n === 4 ? 6 : n + 1); // slots 5 and 6 are one pass
  function set(n, now) { z.stop = n; limit = picked ? rest(END) : rest(TIE); z.to(rest(n), now); tell(); }
  function tell() {
    const n = z.stop, tie = n === TIE && !picked, end = n === END; [head.textContent, text.textContent] = end ? ["Zipped, with two loose ends", `The engine matched nine and you settled one. ${inr(L.L10.gross)} never arrived and nobody knows what the ${inr(B.B10.gross)} is, so both go on the day’s report.`] : tie ? [SLOTS[TIE].head, SLOTS[TIE].text] : n ? [SLOTS[n - 1].head || SLOTS[n].head, SLOTS[n - 1].text || SLOTS[n].text] : first;
    go.textContent = end ? "Unzip" : "Zip it up"; go.disabled = playing > 0; go.hidden = tie; choice.hidden = !tie; hero.classList.toggle("stuck", tie); for (const t of SLOTS[TIE].tags) if (t.dir > 0) { t.e.classList.toggle("ask", tie); t.e.tabIndex = tie ? 0 : -1; }
    if (tie && shown !== n) z.jam(); shown = n;
  }
  async function play() { const me = ++playing; tell(); while (z.stop < (picked ? END : TIE)) { set(next(z.stop)); if (still) z.to(rest(z.stop), true); await wait(z.stop === TIE || z.stop === END ? 900 : 2500); if (playing !== me) return; } playing = 0; tell(); }
  const stopPlay = () => { if (playing) { playing = 0; tell(); } };
  function choose(id) { if (z.stop !== TIE || picked) return; picked = id; playing = 0; for (const t of SLOTS[TIE].tags) if (t.dir > 0) { if (t.id === id) t.off = 0; else { t.off = t.id === "L11" ? -0.62 : 0.62; t.aim = 66; } } set(END); }
  go.onclick = () => { if (z.stop === END) { picked = null; SLOTS[TIE].tags.forEach((t, i) => { t.aim = 0; if (t.dir > 0) t.off = i - 0.5; }); playing = 0; set(0); } else play(); };
  pull.onclick = () => { if (!moved && z.stop < (picked ? END : TIE)) { stopPlay(); set(next(z.stop)); } }; let moved = false, from = 0, base = 0;
  pull.onpointerdown = (e) => { stopPlay(); held = true; moved = false; from = e.clientX; base = z.at - z.pan; pull.setPointerCapture(e.pointerId); };
  pull.onpointermove = (e) => { if (!held) return; if (Math.abs(e.clientX - from) > 5) moved = true; if (!moved) return; const a = Math.max(rest(0), Math.min(limit, base + e.clientX - from + z.pan)); z.to(a); let n = 0; for (let i = 1; i <= END; i++) if (i !== 5 && a >= rest(i) - 8) n = i; if (n !== z.stop) { z.stop = n; tell(); } };
  pull.onpointerup = pull.onpointercancel = () => { if (!held) return; held = false; if (moved) set(z.stop); };
  function place() {
    const y = z.y(), p = z.pan; for (const [i, s] of SLOTS.entries()) { const shut = z.at >= s.end - 26, ok = shut && s.up.length && s.down.length; for (const t of s.tags) { const a = s.mid + t.off * unit; t.drop += (t.aim - t.drop) * 0.12; const x = (t.x = t.x === undefined ? a : t.x + (a - t.x) * 0.16) - p, b = z.edge(a) + 42 + t.drop, tilt = t.drop * 0.16 * (t.off < 0 ? -1 : 1); t.e.style.transform = `translate(${x.toFixed(1)}px, ${(t.dir > 0 ? y - b - 58 : y + b).toFixed(1)}px) rotate(${tilt.toFixed(1)}deg)`; const lost = t.aim > 0, c = ok && !lost && (i !== TIE || picked) ? "done" : (i >= END && z.stop === END) || lost ? "loose" : ""; if (t.c !== c) { t.c = c; t.e.classList.toggle("done", c === "done"); t.e.classList.toggle("loose", c === "loose"); } } }
    pull.style.transform = `translate(${(z.at - p + 6).toFixed(1)}px, ${y.toFixed(1)}px)`;
  }
  (async () => {
    try { const { zip } = await import("./zip.js?v=42"); z = zip(canvas); } catch (e) { console.warn("3D zip unavailable", e); box.remove(); pull.remove(); go.remove(); return; }
    z.stop = 0; z.theme(isDark()); themed.push(() => z.theme(isDark())); fit(); new ResizeObserver(fit).observe(hero); document.fonts.ready.then(fit);
    let on = true, busy = false; const tick = () => { busy = on; if (!on) return; z.draw(performance.now(), held && moved); place(); requestAnimationFrame(tick); }; watch(hero, (v) => { on = v; if (v && !busy) tick(); }); tick(); if (!still) setTimeout(() => z.stop === 0 && !playing && !held && z.jam(), 1400);
  })();
}

/* ---------- every missed match, on the floor ---------- */
(async () => {
  const c = $("#heap"), room = c.parentElement, g = c.getContext("2d"), n = $("#h-n"), go = $("#h-go"), M = D.comparison.stress, most = M.rules.missed_links, few = M.model.missed_links; let model = false, count = 0;
  const say = () => { go.textContent = model ? "Back to the old rules" : "Bring in the model"; $("#h-say").textContent = model ? `missed with the model. It set ${M.model.held_for_review} records aside for a person instead of guessing.` : "missed by the older fixed rules."; };
  function tally(to) { const from = +n.textContent, t0 = performance.now(), me = ++count; if (still) return void (n.textContent = to); const f = () => { if (me !== count) return; const p = Math.min(1, (performance.now() - t0) / 1100); n.textContent = Math.round(from + (to - from) * p); if (p < 1) requestAnimationFrame(f); }; f(); }
  let swap = () => {}; n.textContent = most; say(); go.onclick = () => { model = !model; say(); tally(model ? few : most); swap(); };
  let X; try { X = await import("https://cdn.jsdelivr.net/npm/matter-js@0.20.0/+esm"); } catch (e) { return console.warn("heap unavailable", e); }
  const { Engine, Bodies, Body, Composite, Sleeping } = X.default || X;
  let w = 0, h = 0, tw = 0, th = 0, r = 1, engine, tags = [], fly = [], art, on = false, busy = false, begun = false;
  function draw1(paper, mark) { // one tag, drawn once and stamped many times
    const a = document.createElement("canvas"), k = r * 1.5, p = 5; a.width = (tw + p * 2) * k; a.height = (th + p * 2) * k; const q = a.getContext("2d"); q.scale(k, k); q.translate(p, p); const v = th * 0.26;
    q.shadowColor = "#0007"; q.shadowBlur = 3 * k; q.shadowOffsetY = 1.4 * k; q.fillStyle = paper; q.beginPath(); q.moveTo(v, 0); q.lineTo(tw, 0); q.lineTo(tw, th); q.lineTo(v, th); q.lineTo(0, th - v); q.lineTo(0, v); q.closePath(); q.moveTo(th * 0.38 + th * 0.09, th / 2); q.arc(th * 0.38, th / 2, th * 0.09, 0, 7, true); q.fill("evenodd"); q.shadowColor = "#0000";
    q.strokeStyle = "#2c0d1855"; q.lineWidth = 0.8; q.setLineDash([2.5, 2]); q.strokeRect(th * 0.62, th * 0.12, tw - th * 0.74, th * 0.76); q.fillStyle = mark; q.font = `800 ${th * 0.66}px Geologica, sans-serif`; q.textAlign = "center"; q.textBaseline = "middle"; q.fillText("₹", th * 0.62 + (tw - th * 0.74) / 2, th * 0.54); return a;
  }
  const drop = (k, high) => { for (let i = 0; i < k; i++) { const b = Bodies.rectangle(tw + Math.random() * (w - tw * 2), -high * Math.random() - th, tw, th, { restitution: 0.18, friction: 0.5, density: 0.002, angle: Math.random() * 6.3, chamfer: { radius: 2 } }); b.paint = Math.floor(Math.random() * 3); Body.setAngularVelocity(b, (Math.random() - 0.5) * 0.2); tags.push(b); Composite.add(engine.world, b); } };
  const rouse = () => { for (const b of tags) Sleeping.set(b, false); if (on && !busy) tick(); };
  function paint() {
    g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); const put = (p, a, img) => { g.setTransform(r, 0, 0, r, p.x * r, p.y * r); g.rotate(a); g.drawImage(img, -tw / 2 - 5, -th / 2 - 5, tw + 10, th + 10); };
    for (const b of tags) put(b.position, b.angle, art[b.paint]); for (const f of fly) put(f, f.a, f.wait > 18 ? art[f.paint] : art[3]);
  }
  function step() {
    Engine.update(engine, 1000 / 60); for (const b of tags) if (b.position.y > h + 80) Body.setPosition(b, { x: w / 2, y: -40 });
    for (const f of fly) if (--f.wait < 0) { f.vy -= 0.55; f.x += f.vx; f.y += f.vy; f.a += f.spin; } fly = fly.filter((f) => f.y > -60);
  }
  let last = 0; function tick() { busy = on && (fly.length > 0 || tags.some((b) => !b.isSleeping)); if (!busy) return; const now = performance.now(), slow = now - last > 24 && now - last < 200; last = now; step(); if (slow) step(); paint(); requestAnimationFrame(tick); }
  const settle = () => { for (let i = 0; i < 500; i++) step(); fly = []; paint(); };
  function size() {
    w = room.clientWidth; h = room.clientHeight; r = Math.min(1.75, devicePixelRatio || 1); c.width = w * r; c.height = h * r; const floor = parseFloat(getComputedStyle(room).paddingBottom) * 0.86; tw = Math.sqrt((w * floor * 0.72) / most / 0.66); th = tw * 0.66; art = [draw1("#fff3d6", "#d9452f"), draw1("#ffb9ab", "#6b1730"), draw1("#ff8a77", "#2c0d18"), draw1("#ffd45e", "#0f5c47")];
    engine = Engine.create({ enableSleeping: true, positionIterations: 5, velocityIterations: 4 }); engine.gravity.y = 1.15; tags = []; fly = []; const wall = { isStatic: true, friction: 0.6 }; Composite.add(engine.world, [Bodies.rectangle(w / 2, h + 40, w + 400, 80, wall), Bodies.rectangle(-40, h / 2 - 1500, 80, h + 4000, wall), Bodies.rectangle(w + 40, h / 2 - 1500, 80, h + 4000, wall)]);
    if (begun) { drop(model ? few : most, h); settle(); }
  }
  swap = () => {
    if (!begun) return; if (model) { const go = tags.sort(() => Math.random() - 0.5).splice(0, most - few); go.forEach((b, i) => { Composite.remove(engine.world, b); fly.push({ x: b.position.x, y: b.position.y, a: b.angle, paint: b.paint, vx: (Math.random() - 0.5) * 3, vy: 0, spin: (Math.random() - 0.5) * 0.12, wait: 20 + i * 0.45 }); }); } else { fly = []; drop(most - few, h * 1.2); }
    if (still) return settle(); rouse();
  };
  const shove = (e, power) => { if (!begun || still) return; const q = c.getBoundingClientRect(), x = e.clientX - q.left, y = e.clientY - q.top, far = power > 6 ? 130 : 55; let hit = false; for (const b of tags) { const dx = b.position.x - x, dy = b.position.y - y, d = Math.hypot(dx, dy); if (d < far) { hit = true; Sleeping.set(b, false); const k = (1 - d / far) * power; Body.setVelocity(b, { x: b.velocity.x + (dx / (d || 1)) * k, y: b.velocity.y - k * 0.9 }); Body.setAngularVelocity(b, b.angularVelocity + (Math.random() - 0.5) * 0.1 * k); } } if (hit && on && !busy) tick(); };
  room.addEventListener("pointerdown", (e) => { if (!e.target.closest("button")) shove(e, 15); }); room.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") shove(e, Math.min(5, Math.hypot(e.movementX, e.movementY) * 0.16)); });
  await document.fonts.load("800 20px Geologica", "₹").catch(() => {}); size(); new ResizeObserver(() => { if (room.clientWidth !== w || Math.abs(room.clientHeight - h) > 60) size(); }).observe(room);
  new IntersectionObserver(([e]) => { on = e.isIntersecting; if (!on) return; if (!begun && e.intersectionRatio > 0.3) { begun = true; drop(model ? few : most, h * 1.6); if (still) return settle(); } if (begun && !still && !busy) tick(); }, { threshold: [0, 0.35] }).observe(room);
})();

/* ---------- a bank statement ---------- */
{
  const S = D.statement, raw = $("#raw"), rows = $("#rows"), b = $("#parse"), pairs = S.rows.map((r, i) => [S.lines[i * 2], S.lines[i * 2 + 1], r]);
  raw.innerHTML = pairs.map(([a, c, r]) => `<div>${[a, c].join("\n").replace(r.utr, `<mark>${r.utr}</mark>`).replace(r.reference, `<mark>${r.reference}</mark>`).replace(/([CD])(\d+,\d\d)/, "<mark>$1$2</mark>")}</div>`).join("");
  rows.innerHTML = pairs.map(([, , r]) => `<li><b>${r.entry_type === "reversal" ? "Refund" : "Payment"}</b><b>₹${Number(r.net)}</b><span>${r.reference}</span><span>UTR ${r.utr}</span></li>`).join("");
  const read = async () => { b.disabled = true; [...rows.children, ...raw.children].forEach((e) => e.classList.remove("in", "lit")); await wait(350); for (let i = 0; i < pairs.length; i++) { raw.children[i].classList.add("lit"); await wait(420); rows.children[i].classList.add("in"); await wait(420); } b.disabled = false; b.textContent = "Read it again"; };
  b.onclick = read; let done = false; watch(rows, (v) => { if (v && !done) { done = true; read(); } });
}

/* ---------- speed ---------- */
{
  const b = $("#clock"), N = D.scale.ledger_rows, T = D.scale.match_seconds; let run = 0; const show = (p) => { $("#n-rows").textContent = num(Math.round(N * p)); $("#n-time").textContent = `${(T * p).toFixed(2)} s`; $("#n-bar").style.width = `calc(${(p * 100).toFixed(2)}% - ${(p * 12).toFixed(1)}px)`; };
  show(1); b.onclick = () => { cancelAnimationFrame(run); const t0 = performance.now(); b.textContent = "Start again"; const step = (now) => { const p = Math.max(0, Math.min(1, (now - t0) / 1000 / T)); show(p); if (p < 1) run = requestAnimationFrame(step); }; run = requestAnimationFrame(step); };
}

$("#copy").onclick = async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText($("#cmd").textContent); b.textContent = "Copied"; } catch { getSelection().selectAllChildren($("#cmd")); b.textContent = "Press Ctrl+C"; } setTimeout(() => (b.textContent = "Copy"), 1800); };
