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
    { up: ["L11", "L12"], down: ["B9"], tie: true, head: "It’s stuck", text: `Both of these fit the ${inr(B.B9.gross)} equally well, so the engine won’t guess. You pick.` },
    { up: ["L10"], down: [] }, { up: [], down: ["B10"] },
  ];
  const hero = $(".hero"), canvas = $("#zip"), pull = $("#pull"), go = $("#go"), box = $("#tags"), head = $("#t-head"), text = $("#t-text"), first = [head.textContent, text.textContent]; let z = null, unit = 90, held = false, playing = 0, picked = null, shown = -1, limit = 0;
  for (const s of SLOTS) { const k = Math.max(s.up.length, s.down.length); s.k = k; s.tags = [...s.up.map((id, i) => [id, 1, i, s.up.length]), ...s.down.map((id, i) => [id, -1, i, s.down.length])].map(([id, dir, i, n]) => { const r = dir > 0 ? L[id] : B[id], e = document.createElement(s.tie && dir > 0 ? "button" : "div"); e.innerHTML = `${inr(r.gross)}<small${r.reference.length > 18 ? ' class="long"' : ""}>${r.reference}</small>`; if (s.tie && dir > 0) { e.tabIndex = -1; e.onclick = () => choose(id); } box.append(e); return { id, e, dir, off: (i - (n - 1) / 2) * (k / n), drop: 0, aim: 0 }; }); }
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
    go.textContent = end ? "Unzip" : tie ? "Pick a payment" : "Zip it up"; go.disabled = tie || playing > 0; for (const t of SLOTS[TIE].tags) if (t.dir > 0) { t.e.classList.toggle("ask", tie); t.e.tabIndex = tie ? 0 : -1; }
    if (tie && shown !== n) z.jam(); shown = n;
  }
  async function play() { const me = ++playing; tell(); while (z.stop < (picked ? END : TIE)) { set(next(z.stop)); if (still) z.to(rest(z.stop), true); await wait(z.stop === TIE || z.stop === END ? 900 : 2500); if (playing !== me) return; } playing = 0; tell(); }
  const stopPlay = () => { if (playing) { playing = 0; tell(); } };
  function choose(id) { if (z.stop !== TIE || picked) return; picked = id; for (const t of SLOTS[TIE].tags) if (t.dir > 0) { if (t.id === id) t.off = 0; else { t.off = t.id === "L11" ? -0.62 : 0.62; t.aim = 66; } } set(END); }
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
    try { const { zip } = await import("./zip.js?v=37"); z = zip(canvas); } catch (e) { console.warn("3D zip unavailable", e); box.remove(); pull.remove(); go.remove(); return; }
    z.stop = 0; z.theme(isDark()); themed.push(() => z.theme(isDark())); fit(); new ResizeObserver(fit).observe(hero); document.fonts.ready.then(fit);
    let on = true, busy = false; const tick = () => { busy = on; if (!on) return; z.draw(performance.now(), held && moved); place(); requestAnimationFrame(tick); }; watch(hero, (v) => { on = v; if (v && !busy) tick(); }); tick(); if (!still) setTimeout(() => z.stop === 0 && !playing && !held && z.jam(), 1400);
  })();
}

/* ---------- 9,062 teeth ---------- */
{
  const c = $("#teeth"), g = c.getContext("2d"), N = D.comparison.stress.model.true_links; let who = "model", run = 0, drawn = 0;
  const open = {}; for (const k of ["model", "rules"]) { const n = D.comparison.stress[k].missed_links, s = new Set(); let r = 11; const step = N / n; for (let i = 0; i < n; i++) { r = (r * 16807) % 2147483647; s.add(Math.min(N - 1, Math.floor((i + 0.15 + (0.7 * r) / 2147483647) * step))); } open[k] = s; }
  let per = 0, lines = 0, px = 5, py = 15;
  function size() { const w = c.clientWidth, small = w < 700; px = small ? 3.6 : 5.2; py = small ? 11 : 15.5; per = Math.floor((w - 14) / px); lines = Math.ceil(N / per); const r = Math.min(2, devicePixelRatio || 1); c.width = w * r; c.height = (lines * py + 10) * r; c.style.height = `${lines * py + 10}px`; g.setTransform(r, 0, 0, r, 0, 0); paint(0, drawn); }
  function paint(a, b) {
    const set = open[who], h = py * 0.4; if (a === 0) g.clearRect(0, 0, c.clientWidth, 9999);
    for (let i = a; i < b; i++) { const row = Math.floor(i / per), k = i % per, x = 7 + (row % 2 ? per - 1 - k : k) * px, y = 5 + row * py + py * 0.5, gone = set.has(i), up = i % 2 ? 1 : -1; if (gone) { g.fillStyle = "#1a0a10"; g.fillRect(x - px * 0.6, y - h, px * 1.6, h * 2); g.fillStyle = "#ff6a55"; g.beginPath(); g.arc(x + px * 0.2, y, px * 0.78, 0, 7); g.fill(); } else { g.fillStyle = i % 2 ? "#f3c264" : "#c98a2b"; g.fillRect(x, y - (up > 0 ? h : h * 0.35), px * 0.72, h * 1.35); } }
    for (let i = a; i < b; i++) if (set.has(i)) { const row = Math.floor(i / per), k = i % per, x = 7 + (row % 2 ? per - 1 - k : k) * px, y = 5 + row * py + py * 0.5; g.fillStyle = "#ff8a77"; g.beginPath(); g.arc(x + px * 0.2, y, px * 0.95, 0, 7); g.fill(); }
    let gone = 0; for (const i of set) if (i < b) gone++; $("#r-ok").textContent = num(b - gone); $("#r-open").textContent = num(gone);
  }
  const WHY = { model: "It missed the 43 open ones, and set 62 records aside for a person instead of guessing.", rules: "The older fixed rules miss 203." };
  function start() { $("#r-why").textContent = WHY[who]; cancelAnimationFrame(run); drawn = 0; paint(0, 0); if (still) { drawn = N; return paint(0, N); } const t0 = performance.now(); const step = (now) => { const p = Math.min(1, (now - t0) / 2600), b = Math.round(N * (1 - (1 - p) ** 2)), a = drawn; drawn = b; paint(a, b); if (a === 0) paint(0, b); if (p < 1) run = requestAnimationFrame(step); }; run = requestAnimationFrame(step); }
  document.querySelectorAll("[data-who]").forEach((b) => (b.onclick = () => { who = b.dataset.who; document.querySelectorAll("[data-who]").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); start(); }));
  let w0 = 0; new ResizeObserver(() => { if (c.clientWidth !== w0) { w0 = c.clientWidth; size(); } }).observe(c); let done = false; watch(c, (v) => { if (v && !done) { done = true; start(); } });
}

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
