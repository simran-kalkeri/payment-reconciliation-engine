(() => {
  const D = window.RECON;
  const $ = (id) => document.getElementById(id);
  const SVG = "http://www.w3.org/2000/svg";
  const rupees = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const whole = new Intl.NumberFormat("en-US");
  const money = (paise) => "₹" + rupees.format(paise / 100);
  const likely = (p) => `${Math.min(p * 100, 99.9).toFixed(1)}% likely`;
  const pct = (value) => (value * 100).toFixed(2).replace(/\.?0+$/, "") + "%";

  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function svg(tag, attrs, parent) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
    if (parent) parent.append(node);
    return node;
  }

  /* ---------- Tooltip ---------- */
  const tip = $("tip");
  function showTip(text, x, y) {
    tip.textContent = text;
    tip.hidden = false;
    const width = tip.offsetWidth;
    tip.style.left = Math.min(window.innerWidth - width - 12, x + 14) + "px";
    tip.style.top = (y + 16) + "px";
  }
  function hideTip() { tip.hidden = true; }

  /* ---------- Theme ---------- */
  $("theme").addEventListener("click", () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === "dark"
      : window.matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("recon-theme", root.dataset.theme); } catch (e) { /* private mode */ }
  });

  /* ---------- Reconciliation board ---------- */
  const B = D.board;
  const ledgerById = Object.fromEntries(B.ledger.map((row) => [row.id, row]));
  const creditById = Object.fromEntries(B.credits.map((row) => [row.id, row]));
  const PASS_NAMES = { utr: "Bank UTR", exact: "Exact", split: "Split payment", diagnostic: "Amount check",
    fuzzy: "Probability", batch: "Batch payout" };
  const steps = [...B.steps.map((step) => step.method), "report"];
  const linkOf = {};          // ledger id -> {method, credits, probability}
  B.steps.forEach((step) => step.links.forEach((link) => { linkOf[link.ledger] = { ...link, method: step.method }; }));
  const owner = {};           // credit id -> ledger ids
  Object.values(linkOf).forEach((link) => link.credits.forEach((id) => { (owner[id] = owner[id] || []).push(link.ledger); }));

  // A reversal returns the linked payment with its reference and amount (the engine matched these server-side).
  const reversals = B.credits.filter((row) => row.entry_type === "reversal").map((row) => {
    const paid = B.credits.find((other) => other.entry_type === "payment" && other.normalized === row.normalized
      && other.gross === row.gross && owner[other.id]);
    return { id: row.id, ledger: paid ? owner[paid.id][0] : null, payment: paid && paid.id };
  });

  const FLAG = {
    reference_mismatch: ["Reference changed", "flag"], amount_mismatch: ["Amount mismatch", "flag"],
    split_settlement: ["Split", "flag"], reversed_payment: ["Reversed", "stamp"],
    missing_settlement: ["Missing", "stamp"], ambiguous_match: ["Needs review", "held"],
    unexpected_settlement: ["Unexpected", "stamp"],
  };
  const LATE_FLAGS = new Set(["reversed_payment", "missing_settlement", "ambiguous_match", "unexpected_settlement"]);

  function probabilityText(id) {
    const value = linkOf[id] && linkOf[id].probability;
    return value === null || value === undefined ? "" : ` (${likely(value)})`;
  }
  const join = (ids) => ids.length < 2 ? ids.join("") : ids.slice(0, -1).join(", ") + " and " + ids[ids.length - 1];
  const of = (method) => (B.steps.find((step) => step.method === method) || { links: [] }).links;

  const EXPLAIN = {
    utr: () => ["Bank UTR first",
      `When both sides carry the bank's 12-digit transaction reference (UTR), they are the same payment, whatever the reference text says. ${join(of("utr").map((l) => l.ledger))} and ${join(of("utr").flatMap((l) => l.credits))} share one, so they link, and the changed reference is reported.`],
    exact: () => ["Exact reference and amount",
      "References are normalized first: uppercase, no spaces, and rail prefixes such as UPI/ and NEFT- removed. That is how " +
      `${join(of("exact").flatMap((l) => l.credits))} matches ${join(of("exact").map((l) => l.ledger))}.`],
    split: () => {
      const link = of("split")[0];
      const parts = link ? link.credits.map((id) => money(creditById[id].gross)).join(" + ") : "";
      return ["Split payments", link ? `${link.ledger} was paid in parts under its own reference: ${parts}. ` +
        "The parts link only because exactly one combination adds up to the expected amount; if two fit, a person decides." : ""];
    },
    diagnostic: () => {
      const link = of("diagnostic")[0];
      const gap = link ? ledgerById[link.ledger].gross - creditById[link.credits[0]].gross : 0;
      return ["Same reference, different amount", link ? `${link.credits[0]} is the only unclaimed credit with ` +
        `${link.ledger}'s reference, but it is ${money(Math.abs(gap))} ${gap > 0 ? "short" : "over"}. It links, and the gap becomes an amount mismatch.` : ""];
    },
    fuzzy: () => ["Match probability",
      "A small logistic model scores the remaining near misses on reference similarity, truncation, amount and date gaps, and how far each pair leads its rivals. " +
      of("fuzzy").map((l) => `${l.ledger}${probabilityText(l.ledger)}`).join(" and ") +
      ` link. ${join(B.review)} are exactly as close to the same credit as each other, so neither links.`],
    batch: () => {
      const links = of("batch");
      const payout = links.length ? links[0].credits[0] : "";
      return ["Batch payouts", links.length ? `${payout} is one credit of ${money(creditById[payout].gross)}. ` +
        `Exactly one set of the day's open entries adds up to it: ${join(links.map((l) => l.ledger))}.` : ""];
    },
    report: () => {
      const missing = B.ledger.filter((row) => row.flags.includes("missing_settlement")).map((row) => row.id);
      const unexpected = B.credits.filter((row) => row.flags.includes("unexpected_settlement")).map((row) => row.id);
      const rev = reversals.find((item) => item.ledger);
      return ["The daily report",
        `What is left becomes the day's exceptions: ${join(missing)} never arrived, ${join(B.review)} wait for a person, ` +
        `${join(unexpected)} was never expected${rev ? `, and ${rev.id} reverses the payment that settled ${rev.ledger}` : ""}.`];
    },
  };

  let step = 0;   // number of steps applied

  const stepName = (method) => method === "report" ? "Daily report" : PASS_NAMES[method];

  function passList() {
    $("passes").replaceChildren(...steps.map((method, index) => {
      const item = el("li");
      const button = el("button");
      button.type = "button";
      button.append(el("span", index < step - 1 ? "\u2713" : String(index + 1), "dot"), el("span", stepName(method), "name"));
      button.setAttribute("aria-label", `${index + 1}. ${stepName(method)}`);
      button.addEventListener("click", () => { stop(); go(index + 1); });
      if (index < step - 1) item.className = "done";
      if (index === step - 1) { item.className = "current"; button.setAttribute("aria-current", "step"); }
      item.append(button);
      return item;
    }));
  }

  function tagsFor(kind, row) {
    const tags = [];
    if (kind === "ledger") {
      const link = linkOf[row.id];
      const index = link ? steps.indexOf(link.method) : -1;
      if (link && index < step) {
        tags.push([`${PASS_NAMES[link.method]} with ${link.credits.join(" + ")}`, "pass"]);
        row.flags.filter((flag) => !LATE_FLAGS.has(flag)).forEach((flag) => tags.push(FLAG[flag]));
      }
      if (step === steps.length) row.flags.filter((flag) => LATE_FLAGS.has(flag)).forEach((flag) => tags.push(FLAG[flag]));
    } else {
      const owners = owner[row.id];
      const index = owners ? steps.indexOf(linkOf[owners[0]].method) : -1;
      if (owners && index < step) tags.push([`${PASS_NAMES[linkOf[owners[0]].method]} with ${owners.join(", ")}`, "pass"]);
      if (step === steps.length) {
        row.flags.filter((flag) => LATE_FLAGS.has(flag)).forEach((flag) => tags.push(FLAG[flag]));
        if (!owners && !row.flags.length && row.entry_type === "payment") tags.push([`Held with ${join(B.review)}`, "held"]);
        const rev = reversals.find((item) => item.id === row.id);
        if (rev) tags.push([rev.ledger ? `Reverses ${rev.payment}, paid for ${rev.ledger}` : "Unmatched reversal", "stamp"]);
      }
    }
    return tags;
  }

  function rowNode(kind, row) {
    const item = el("li");
    item.dataset.id = row.id;
    item.tabIndex = 0;
    item.append(el("span", row.id, "id"));
    const ref = el("span", null, "ref");
    if (kind === "credit" && row.normalized !== row.reference.toUpperCase().replace(/\s/g, "")) {
      const prefix = row.reference.slice(0, row.reference.length - row.normalized.length);
      ref.append(el("s", prefix), document.createTextNode(row.normalized));
      ref.title = "The engine removes the payment-rail prefix " + prefix;
    } else {
      ref.textContent = row.reference;
    }
    item.append(ref, el("span", (row.entry_type === "reversal" ? "−" : "") + money(row.gross), "amt"));
    const sub = el("span", null, "sub");
    if (kind === "ledger") {
      sub.textContent = row.note;
    } else {
      const bits = [];
      if (row.entry_type === "reversal") bits.push("Debit: money returned to the customer.");
      else if (row.fee) bits.push(`Paid ${money(row.gross - row.fee)} after a ${money(row.fee)} fee.`);
      if (row.utr) bits.push(`UTR ${row.utr}.`);
      sub.textContent = bits.join(" ");
    }
    item.append(sub);
    const tags = el("span", null, "tags");
    const stamped = new Set(["Missing", "Needs review", "Unexpected", "Reversed"]);
    tagsFor(kind, row).filter(([text]) => !stamped.has(text)).forEach(([text, cls]) => tags.append(el("span", text, "tag " + cls)));
    item.append(tags);
    const link = kind === "ledger" ? linkOf[row.id] : owner[row.id] && linkOf[owner[row.id][0]];
    if (link && steps.indexOf(link.method) < step) {
      item.classList.add("linked");
      if (steps.indexOf(link.method) === step - 1) item.classList.add("fresh");
    }
    const classes = tagsFor(kind, row).map(([, cls]) => cls);
    if (step === steps.length) {
      const words = { missing_settlement: "Missing", ambiguous_match: "Review", unexpected_settlement: "Unexpected", reversed_payment: "Reversed" };
      let word = row.flags.map((flag) => words[flag]).find(Boolean);
      if (!word && classes.includes("held")) word = "Review";
      if (word) item.append(el("span", word, "rubber" + (word === "Review" ? " review" : "")));
    }
    if (classes.includes("stamp") && !item.classList.contains("linked")) item.classList.add("exception");
    if (classes.includes("held")) item.classList.add("held");
    return item;
  }

  function renderRows() {
    $("ledger").replaceChildren(...B.ledger.map((row) => rowNode("ledger", row)));
    $("credits").replaceChildren(...B.credits.map((row) => rowNode("credit", row)));
  }

  function drawWires() {
    const wires = $("wires");
    wires.replaceChildren();
    if (getComputedStyle(wires).display === "none") return;
    const box = wires.getBoundingClientRect();
    const width = box.width;
    wires.setAttribute("viewBox", `0 0 ${width} ${box.height}`);
    const centre = (list, id) => {
      const node = $(list).querySelector(`[data-id="${id}"]`);
      const rect = node.getBoundingClientRect();
      return rect.top - box.top + Math.min(rect.height / 2, 22);
    };
    const curve = (y1, y2, cls, ledger, credit) => {
      const a = 12, b = width - 12;
      const path = svg("path", { d: `M${a} ${y1} C ${width * 0.5} ${y1}, ${width * 0.5} ${y2}, ${b} ${y2}`, class: cls }, wires);
      path.dataset.ledger = ledger;
      path.dataset.credit = credit;
      svg("circle", { cx: a, cy: y1, r: 3.5 }, wires);
      svg("circle", { cx: b, cy: y2, r: 3.5 }, wires);
    };
    Object.values(linkOf).forEach((link) => {
      const index = steps.indexOf(link.method);
      if (index >= step) return;
      link.credits.forEach((id) => curve(centre("ledger", link.ledger), centre("credits", id),
        index === step - 1 ? "fresh" : "", link.ledger, id));
    });
    if (step === steps.length) {
      reversals.filter((item) => item.ledger).forEach((item) =>
        curve(centre("ledger", item.ledger), centre("credits", item.id), "reversal", item.ledger, item.id));
    }
  }

  function light(id, on) {
    const ledgerIds = new Set(), creditIds = new Set();
    if (on) {
      if (ledgerById[id]) {
        ledgerIds.add(id);
        if (linkOf[id] && steps.indexOf(linkOf[id].method) < step) linkOf[id].credits.forEach((c) => creditIds.add(c));
      } else {
        creditIds.add(id);
        (owner[id] || []).forEach((l) => { if (steps.indexOf(linkOf[l].method) < step) ledgerIds.add(l); });
      }
    }
    document.querySelectorAll("#ledger li").forEach((li) => li.classList.toggle("lit", ledgerIds.has(li.dataset.id)));
    document.querySelectorAll("#credits li").forEach((li) => li.classList.toggle("lit", creditIds.has(li.dataset.id)));
    document.querySelectorAll("#wires path").forEach((path) =>
      path.classList.toggle("lit", on && (path.dataset.ledger === id || path.dataset.credit === id)));
  }

  const linkedLedger = () => B.ledger.filter((row) => linkOf[row.id] && steps.indexOf(linkOf[row.id].method) < step).length;
  const claimedCredits = () => B.credits.filter((row) => owner[row.id] && steps.indexOf(linkOf[owner[row.id][0]].method) < step).length;

  function render() {
    passList();
    renderRows();
    drawWires();
    const explain = $("explain");
    const badge = el("span", String(step), "badge");
    const body = el("div");
    if (step === 0) {
      body.append(el("h3", "Nothing linked yet"),
        el("p", "Each pass only looks at what earlier, stronger passes left unclaimed, and links only what it can decide uniquely."));
    } else {
      const [title, text] = EXPLAIN[steps[step - 1]]();
      body.append(el("h3", title), el("p", text));
    }
    explain.replaceChildren(badge, body);
    explain.classList.toggle("final", step === steps.length);
    $("ledger-count").textContent = `${linkedLedger()} of ${B.ledger.length} linked`;
    $("credit-count").textContent = `${claimedCredits()} of ${B.credits.filter((row) => row.entry_type === "payment").length} claimed`;
    const next = $("next");
    next.textContent = step === 0 ? "Run the first pass" : step === steps.length ? "Replay from pass 1"
      : step === steps.length - 1 ? "Build the daily report" : `Next: ${PASS_NAMES[steps[step]]}`;
    $("reset").disabled = step === 0;
    $("play").textContent = timer ? "Pause" : step === steps.length ? "Play again" : "Play all";
  }

  let timer = null;
  function go(target) { step = Math.max(0, Math.min(steps.length, target)); render(); }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  $("next").addEventListener("click", () => { stop(); go(step === steps.length ? 1 : step + 1); });
  $("reset").addEventListener("click", () => { stop(); go(0); $("next").focus(); });
  $("play").addEventListener("click", () => {
    if (timer) { stop(); render(); return; }
    if (step === steps.length) step = 0;
    timer = setInterval(() => {
      if (step >= steps.length) { stop(); render(); return; }
      go(step + 1);
      if (step === steps.length) { stop(); render(); }
    }, 1700);
    go(step + 1);
  });

  /* ---------- Reference slips ---------- */
  // Mark what the bank changed: a rail prefix, a cut, swapped characters, or a whole new reference.
  function diffCodes(sent, expected) {
    const a = el("code"), b = el("code");
    const upper = sent.toUpperCase();
    if (upper.endsWith(expected) && upper.length > expected.length) {
      a.append(el("del", sent.slice(0, sent.length - expected.length)), sent.slice(sent.length - expected.length));
      b.append(expected);
    } else if (expected.startsWith(upper) && expected.length > upper.length) {
      a.append(sent, el("span", expected.slice(upper.length), "ghost"));
      b.append(expected);
    } else if (upper.length === expected.length) {
      for (let i = 0; i < upper.length; i += 1) {
        if (upper[i] === expected[i]) { a.append(sent[i]); b.append(expected[i]); }
        else { a.append(el("mark", sent[i])); b.append(el("mark", expected[i])); }
      }
    } else {
      a.append(el("span", sent, "alt"));
      b.append(expected);
    }
    return [a, b];
  }
  const SLIP = [
    ["B2", "A rail prefix was added"], ["B6", "Cut to 12 characters"], ["B7", "Two digits swapped"], ["B1", "Replaced outright"],
  ];
  $("slip").replaceChildren(...SLIP.filter(([id]) => owner[id]).map(([id, what]) => {
    const credit = creditById[id], ledger = ledgerById[owner[id][0]], link = linkOf[ledger.id];
    const item = el("li", null, "slip-card");
    const top = el("div", null, "slip-top");
    top.append(el("span", `Credit ${id}`), el("b", money(credit.gross)));
    const [sentCode, expectedCode] = diffCodes(credit.reference, ledger.reference);
    const sent = el("div");
    sent.append(el("span", "Bank sent", "label"), sentCode);
    const expected = el("div", null, "expected");
    expected.append(el("span", `Ledger ${ledger.id} expected`, "label"), expectedCode);
    if (link.method === "utr") expected.append(el("span", `Same UTR on both: ${credit.utr}`, "label"));
    const verdict = el("p", null, "verdict");
    verdict.append(el("span", "Linked by"), el("span", PASS_NAMES[link.method] +
      (link.probability ? `, ${likely(link.probability)}` : ""), "tag pass"));
    item.append(top, el("p", what, "what"), sent, expected, verdict);
    return item;
  }));

  for (const list of ["ledger", "credits"]) {
    const node = $(list);
    node.addEventListener("mouseover", (event) => { const li = event.target.closest("li"); if (li) light(li.dataset.id, true); });
    node.addEventListener("mouseleave", () => light(null, false));
    node.addEventListener("focusin", (event) => { const li = event.target.closest("li"); if (li) light(li.dataset.id, true); });
    node.addEventListener("focusout", () => light(null, false));
  }

  /* ---------- Results ---------- */
  const stress = D.comparison.stress, standard = D.comparison.standard;
  $("recall-model").textContent = pct(stress.model.link_recall);
  $("recall-rules").textContent = pct(stress.rules.link_recall);
  const wrongLinks = [stress, standard].reduce((sum, b) => sum + b.model.false_links + b.rules.false_links, 0);
  const trueLinks = stress.model.true_links + standard.model.true_links;
  $("false-links").textContent = String(wrongLinks);
  const sealValue = $("seal-value");
  sealValue.replaceChildren((stress.model.link_recall * 100).toFixed(2), el("small", "%"));
  $("seal-caption").textContent = `${pct(stress.model.link_recall)} of ${whole.format(stress.model.true_links)} true links found on the harder ` +
    `benchmark, with ${wrongLinks} wrong links on either benchmark.`;
  $("fact-recall").textContent = pct(stress.model.link_recall);
  $("fact-rows").textContent = whole.format(D.scale.ledger_rows);
  $("fact-scale").textContent = `${D.scale.match_seconds.toFixed(1)} s`;
  $("serial").replaceChildren(...["UPI", "NEFT", "IMPS", "RTGS", "MT940", "camt.053"].map((name) => el("span", name)));
  $("microprint").textContent = ("RECONCILED ON EVIDENCE / UTR / EXACT / SPLIT / AMOUNT / PROBABILITY / BATCH / " +
    "NO GUESSES / HELD FOR REVIEW WHEN TIED / ").repeat(14);

  /* ---------- Guilloche: banknote linework, generated ---------- */
  function rosette() {
    const host = $("rosette");
    const ring = (cls, parent, count, base, amp, lobes, extra) => {
      const g = svg("g", { class: "ring " + cls }, parent);
      for (let i = 0; i < count; i += 1) {
        const phase = (i / count) * Math.PI * 2;
        let d = "";
        for (let s = 0; s <= 720; s += 1) {
          const t = (s / 720) * Math.PI * 2;
          const r = base + amp * Math.sin(lobes * t + phase) + extra * Math.cos((lobes * 2 + 1) * t - phase * 2);
          d += `${s ? "L" : "M"}${(r * Math.cos(t)).toFixed(2)} ${(r * Math.sin(t)).toFixed(2)}`;
        }
        svg("path", { d }, g);
      }
    };
    const outer = svg("g", { class: "spin" }, host);
    ring("c", outer, 36, 228, 11, 30, 3);
    ring("a", outer, 22, 192, 18, 18, 4);
    const inner = svg("g", { class: "spin rev" }, host);
    ring("b", inner, 18, 155, 13, 12, 3);
    svg("circle", { r: 132, class: "disc" }, host);
    svg("circle", { r: 122, class: "disc-inner" }, host);
    const defs = svg("defs", {}, host);
    svg("path", { id: "seal-path", d: "M -110 0 a 110 110 0 1 1 220 0 a 110 110 0 1 1 -220 0" }, defs);
    const text = svg("text", {}, host);
    const path = svg("textPath", { href: "#seal-path", startOffset: "0", textLength: "688", lengthAdjust: "spacing" }, text);
    path.textContent = `${whole.format(stress.model.predicted_links)} OF ${whole.format(stress.model.true_links)} LINKS FOUND / ` +
      `HELD-OUT SEED 271828 / ${wrongLinks ? whole.format(wrongLinks) : "NONE"} LINKED WRONGLY / `;
  }
  function waves(id, lines, amp) {
    const host = $(id);
    if (!host) return;
    host.setAttribute("viewBox", "0 0 1000 400");
    for (let family = 0; family < 2; family += 1) {
      for (let i = 0; i < lines; i += 1) {
        const y0 = (i / lines) * 440 - 20;
        let d = "";
        for (let x = 0; x <= 1000; x += 8) {
          const y = y0 + amp * Math.sin(x / (family ? 61 : 83) + i * 0.37 + family * 2) + amp * 0.4 * Math.sin(x / 23 + i * 0.9);
          d += `${x ? "L" : "M"}${x} ${y.toFixed(1)}`;
        }
        svg("path", { d }, host);
      }
    }
  }
  rosette();
  waves("hero-waves", 26, 18);
  waves("desk-waves", 20, 14);
  waves("scale-waves", 16, 16);

  function countsChart() {
    const host = $("counts-chart");
    const width = host.clientWidth;
    const small = width < 520;
    const groups = [
      ["True links missed", "missed_links"],
      ["Entries held for review", "held_for_review"],
      ["Wrong links", "false_links"],
    ];
    const series = [["model", "Probability model"], ["rules", "Score/margin rules"]];
    const max = Math.max(...groups.flatMap(([, key]) => series.map(([name]) => stress[name][key])));
    const left = small ? 0 : 190, right = 56, bar = 16, gap = 2, groupGap = small ? 46 : 30;
    const top = 6;
    const groupHeight = series.length * (bar + gap) + groupGap + (small ? 18 : 0);
    const height = top + groups.length * groupHeight;
    const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img",
      "aria-label": groups.map(([label, key]) => `${label}: model ${stress.model[key]}, rules ${stress.rules[key]}`).join("; ") });
    const scale = (value) => (value / max) * (width - left - right);
    svg("line", { x1: left, x2: left, y1: 0, y2: height - groupGap + 6, class: "axis" }, chart);
    groups.forEach(([label, key], g) => {
      const y0 = top + g * groupHeight + (small ? 18 : 0);
      const text = svg("text", { x: small ? 0 : left - 12, y: small ? y0 - 6 : y0 + bar + 4, class: "label",
        "text-anchor": small ? "start" : "end" }, chart);
      text.textContent = label;
      series.forEach(([name, title], s) => {
        const value = stress[name][key];
        const y = y0 + s * (bar + gap);
        const w = Math.max(scale(value), 0);
        if (w > 0) {
          const r = Math.min(4, w);
          svg("path", { d: `M${left} ${y} h${w - r} a${r} ${r} 0 0 1 ${r} ${r} v${bar - 2 * r} a${r} ${r} 0 0 1 ${-r} ${r} h${-(w - r)} z`,
            class: "bar " + name }, chart);
        } else {
          svg("rect", { x: left, y, width: 2, height: bar, class: "bar " + name }, chart);
        }
        const valueText = svg("text", { x: left + w + 8, y: y + bar - 3, class: "value" }, chart);
        valueText.textContent = whole.format(value);
        const hit = svg("rect", { x: left, y: y - 1, width: Math.max(w + 50, 60), height: bar + 2, class: "hit" }, chart);
        hit.addEventListener("mousemove", (event) => showTip(`${title}: ${whole.format(value)} ${label.toLowerCase()}`, event.clientX, event.clientY));
        hit.addEventListener("mouseleave", hideTip);
      });
    });
    host.replaceChildren(chart);
  }

  function categoryTable() {
    const rows = [
      ["reference_mismatch", "recall", "References the bank changed, found"],
      ["amount_mismatch", "recall", "Amount mismatches, found"],
      ["missing_settlement", "precision", "Flagged missing that really were"],
      ["duplicate_settlement", "recall", "Duplicate settlements, found"],
      ["late_settlement", "recall", "Late settlements, found"],
      ["split_settlement", "recall", "Split payments, found"],
      ["reversed_payment", "recall", "Reversals, found"],
    ];
    const cell = (metric, kind) => {
      const total = kind === "recall" ? metric.tp + metric.fn : metric.tp + metric.fp;
      const td = el("td", pct(metric[kind]));
      td.append(el("small", `${whole.format(metric.tp)} of ${whole.format(total)}`));
      return td;
    };
    $("category-table").tBodies[0].replaceChildren(...rows.map(([key, kind, label]) => {
      const tr = el("tr");
      const ruleMetric = stress.rules.error_metrics[key], modelMetric = stress.model.error_metrics[key];
      tr.append(el("th", label));
      tr.firstChild.scope = "row";
      const a = cell(ruleMetric, kind), b = cell(modelMetric, kind);
      if (modelMetric[kind] > ruleMetric[kind]) b.className = "better";
      tr.append(a, b);
      return tr;
    }));
    $("standard-note").textContent = `On the original benchmark both configurations find ${whole.format(standard.model.predicted_links)} of ` +
      `${whole.format(standard.model.true_links)} links with no wrong ones. The ${standard.model.missed_links} misses are deliberate ties ` +
      "that no reference can separate, and both send them to review.";
  }

  function curveChart() {
    const host = $("curve-chart");
    const width = host.clientWidth;
    const height = Math.round(Math.min(260, Math.max(200, width * 0.48)));
    const m = { top: 14, right: 18, bottom: 34, left: 40 };
    const points = D.curve;
    const maxY = Math.ceil(Math.max(...points.map((p) => p.review_queue)) / 100) * 100;
    const x = (t) => m.left + ((t - 0.5) / 0.5) * (width - m.left - m.right);
    const y = (v) => height - m.bottom - (v / maxY) * (height - m.top - m.bottom);
    const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img",
      "aria-label": points.map((p) => `threshold ${p.threshold}: ${p.review_queue} held`).join(", ") });
    for (let v = 0; v <= maxY; v += 100) {
      svg("line", { x1: m.left, x2: width - m.right, y1: y(v), y2: y(v), class: v ? "grid" : "axis" }, chart);
      svg("text", { x: m.left - 8, y: y(v) + 4, "text-anchor": "end" }, chart).textContent = v;
    }
    [0.5, 0.6, 0.7, 0.8, 0.9, 1.0].forEach((t) => {
      svg("text", { x: x(t), y: height - m.bottom + 18, "text-anchor": "middle" }, chart).textContent = t.toFixed(1);
    });
    svg("text", { x: width - m.right, y: height - 2, "text-anchor": "end" }, chart).textContent = "probability threshold";
    svg("path", { d: points.map((p, i) => `${i ? "L" : "M"}${x(p.threshold)} ${y(p.review_queue)}`).join(" "), class: "curve" }, chart);
    points.forEach((p) => svg("circle", { cx: x(p.threshold), cy: y(p.review_queue), r: 4,
      class: p.threshold === D.threshold ? "chosen" : "dot" }, chart));
    const chosen = points.find((p) => p.threshold === D.threshold);
    if (chosen) {
      svg("text", { x: x(chosen.threshold) + 4, y: y(chosen.review_queue) + 22, class: "value" }, chart)
        .textContent = `in use: ${chosen.threshold}, ${chosen.review_queue} held`;
    }
    const hit = svg("rect", { x: m.left, y: m.top, width: width - m.left - m.right, height: height - m.top - m.bottom, class: "hit" }, chart);
    hit.addEventListener("mousemove", (event) => {
      const box = chart.getBoundingClientRect();
      const px = (event.clientX - box.left) * (width / box.width);
      const nearest = points.reduce((a, b) => Math.abs(x(a.threshold) - px) < Math.abs(x(b.threshold) - px) ? a : b);
      showTip(`Threshold ${nearest.threshold}: ${nearest.review_queue} held for review, ${nearest.model_links} model links, ` +
        `${pct(nearest.precision)} precision`, event.clientX, event.clientY);
    });
    hit.addEventListener("mouseleave", hideTip);
    host.replaceChildren(chart);
  }

  const S = D.scale;
  $("scale-rows").append(`${S.ledger_rows === 1000000 ? "One million" : whole.format(S.ledger_rows)} ledger rows, matched in `,
    el("em", `${S.match_seconds.toFixed(1)} seconds`));
  const detail = $("scale-detail");
  detail.append(`Against ${whole.format(S.settlement_rows)} bank entries, at ${whole.format(S.rows_per_second)} rows per second, ` +
    `in memory on a `);
  const run = el("a", "GitHub Actions runner");
  run.href = S.run;
  detail.append(run, `. Peak traced memory was ${(S.match_peak_mib / 1024).toFixed(1)} GB, mostly the evidence kept for every link. ` +
    `${pct(S.held_for_review / S.ledger_rows)} of entries were held for review.`);

  /* ---------- Statements ---------- */
  const mt940 = $("mt940");
  D.statement.lines.forEach((line, index) => {
    if (index) mt940.append("\n");
    const match = line.match(/^(:\d{2}[A-Z]?:)(.*)$/);
    if (match) { mt940.append(el("span", match[1], "tagname"), match[2]); } else { mt940.append(line); }
  });
  $("parsed").tBodies[0].replaceChildren(...D.statement.rows.map((row) => {
    const tr = el("tr");
    tr.append(el("td", row.reference), el("td", "₹" + rupees.format(Number(row.net))), el("td", row.utr || "none"),
      el("td", row.entry_type === "reversal" ? "Reversal" : "Payment", row.entry_type === "reversal" ? "rev" : ""));
    return tr;
  }));

  /* ---------- Copy buttons ---------- */
  document.querySelectorAll(".copy").forEach((button) => button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.parentElement.querySelector("code").textContent);
      button.textContent = "Copied";
    } catch (e) {
      button.textContent = "Select and copy";
    }
    setTimeout(() => { button.textContent = "Copy"; }, 1800);
  }));

  /* ---------- Layout ---------- */
  function layout() { drawWires(); countsChart(); curveChart(); }
  render();
  categoryTable();
  countsChart();
  curveChart();
  let lastWidth = window.innerWidth;
  window.addEventListener("resize", () => {
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    layout();
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
})();
