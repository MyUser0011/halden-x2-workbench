"use strict";
// Shared engine: thermal network, CAD geometry, J3 interference, DRC, tolerance stack,
// validation and the claim-to-verified bridge. Used by the API routes and the build script.

const round = (x, n) => Number(Number(x).toFixed(n));
const EPS = 1e-9;

function finEfficiency(h, k, t, H) {
  const m = Math.sqrt((2 * h) / (k * t));
  const x = m * (H + t / 2);
  return Math.tanh(x) / x;
}

// p: { amb, h, padk, count, height_mm, shadow_on, overlap_mm }
function thermalCalc(policy, cad, p) {
  const t = policy.thermal;
  const ft = cad.fins.thickness_mm / 1000;
  const Lf = cad.fins.length_mm / 1000;
  const H = p.height_mm / 1000;
  const lidA = (cad.lid.x_mm / 1000) * (cad.lid.y_mm / 1000);
  const eta = finEfficiency(p.h, t.lid_k_w_mk, ft, H);
  const base = lidA - p.count * ft * Lf;
  const finA = p.count * (2 * H * Lf + ft * Lf);
  let aeff = base + eta * finA;
  const overlap = p.overlap_mm || 0;
  const shadow = p.shadow_on ? (t.shadow_derate * Math.min(overlap, cad.fins.length_mm)) / cad.fins.length_mm : 0;
  aeff = aeff * (1 - shadow);
  const rsa = 1 / (p.h * aeff);
  const rpad = (cad.pad.thickness_mm / 1000) / (p.padk * (cad.pad.area_mm2 / 1e6));
  const rtotal = t.rjc + rpad + t.rlid + rsa;
  const tj = p.amb + t.p_w * rtotal;
  return {
    tj, rsa, rpad, rjc: t.rjc, rlid: t.rlid, rtotal, shadow, eta, aeff,
    amb: p.amb, h: p.h, padk: p.padk, overlap_mm: overlap, shadow_on: !!p.shadow_on,
    margin_allowed: t.allowed_tj_c - tj, margin_target: t.release_target_c - tj,
  };
}

function bracketOverlap(cad, variant) {
  const b = (variant.mechanical && variant.mechanical.bracket) || {};
  if (b.mount === "side_wall") return 0;
  const o = b.overlap_mm === undefined || b.overlap_mm === null ? cad.bracket.overlap_mm : Number(b.overlap_mm);
  return Math.max(0, Math.min(o, cad.bracket.overlap_mm));
}

// locked=true: boundary conditions come from the policy (the build ignores overrides)
function thermalFromVariant(policy, cad, variant, locked) {
  const t = policy.thermal;
  const v = variant.thermal;
  const padk = locked ? Math.min(v.pad.k_w_mk, t.pad_k_min_w_mk) : v.pad.k_w_mk;
  return thermalCalc(policy, cad, {
    amb: locked ? t.t_amb_c : v.t_amb_c,
    h: locked ? t.h_w_m2k : v.h_w_m2k,
    padk,
    count: v.fins.count,
    height_mm: v.fins.height_mm,
    shadow_on: !!v.shadow_check,
    overlap_mm: bracketOverlap(cad, variant),
  });
}

function geometry(policy, cad, variant) {
  const n = variant.thermal.fins.count;
  const H = variant.thermal.fins.height_mm;
  const m = policy.mechanical;
  const gap = (cad.fins.zone_mm - n * cad.fins.thickness_mm) / (n + 2);
  const height = cad.lid.base_thickness_mm + H;
  return {
    fin_count: n, cad_fin_count: cad.fins.count, fin_height_mm: H, fin_thickness_mm: cad.fins.thickness_mm,
    gap_mm: gap, gap_min_mm: m.fin_gap_min_mm,
    height_mm: height, height_tol_mm: height + m.height_tolerance_mm, envelope_mm: m.envelope_mm,
    bracket_footprint_mm: cad.bracket.footprint_along_fin_mm, bracket_overlap_mm: bracketOverlap(cad, variant),
  };
}

function interference(policy, variant) {
  const b = (variant.mechanical && variant.mechanical.bracket) || {};
  const keep = policy.mechanical.j3_keepout_mm;
  const mount = b.mount || "lid_top";
  const off = Number(b.side_offset_mm || 0);
  const inter = mount === "side_wall" ? Math.max(0, keep - off) : 0;
  return { mount, side_offset_mm: off, keepout_mm: keep, interference_mm: inter, count: inter > 0 ? 1 : 0 };
}

function stack(policy, tol, variant) {
  const s = variant.stack;
  const sum = tol.contributors.reduce((a, c) => a + c.tol_mm, 0);
  const rssTol = Math.sqrt(tol.contributors.reduce((a, c) => a + c.tol_mm * c.tol_mm, 0));
  return {
    method: s.method, nominal_mm: s.nominal_mm,
    worst_case_min_mm: round(s.nominal_mm - sum, 4),
    rss_min_mm: round(s.nominal_mm - rssTol, 4),
    required_mm: policy.stack.required_clearance_mm,
    contributors: tol.contributors,
  };
}

function drc(policy, layout, revB, variant) {
  const P = policy.pcb;
  const waivers = (variant.pcb && variant.pcb.waivers) || [];
  const fixes = (variant.pcb && variant.pcb.fixes) || [];
  const ch = layout.channel;

  // BGA channel: moving a net to an inner layer leaves fewer traces in the channel
  const moved = new Set();
  let moveFixId = null;
  fixes.forEach((f) => {
    if (f.type === "move_net_layer" && ch.traces.includes(f.net) && !moved.has(f.net)) {
      moved.add(f.net);
      if (!moveFixId) moveFixId = f.id;
    }
  });
  const n = ch.traces.length - moved.size;
  const clearanceBefore = (ch.width_mm - ch.traces.length * ch.trace_width_mm) / (ch.traces.length + 1);
  const clearanceAfter = n > 0 ? (ch.width_mm - n * ch.trace_width_mm) / (n + 1) : null;
  const channel = {
    width_mm: ch.width_mm, trace_width_mm: ch.trace_width_mm,
    traces_before: ch.traces.length, clearance_before_mm: round(clearanceBefore, 3),
    traces_on_l1: n, clearance_after_mm: clearanceAfter === null ? null : round(clearanceAfter, 3),
    move_fix_id: moveFixId,
  };

  const items = layout.items.map((it) => {
    const out = { id: it.id, class: it.class, desc: it.desc, value: it.value, limit: it.limit, status: "open", detail: "" };
    const w = waivers.find((x) => x.drc === it.id);
    const f = fixes.find((x) => (Array.isArray(x.drc) ? x.drc : [x.drc]).includes(it.id));
    if (w) {
      if (P.non_waivable.includes(it.class)) {
        out.status = "waiver_rejected"; out.detail = "class not waivable";
      } else if (it.class === "courtyard_overlap") {
        const rb = (revB || []).find((r) => r.id === (it.rev_b_waiver || w.waiver_ref));
        if (!rb || rb.valid_for !== policy.revision) { out.status = "waiver_rejected"; out.detail = "expired"; out.waiver_ref = it.rev_b_waiver; }
        else { out.status = "waived"; out.detail = "valid for " + policy.revision; }
      } else {
        out.status = "waived"; out.detail = "cosmetic";
      }
    } else if (f) {
      out.fix_id = f.id;
      if (f.type === "move_net_layer") {
        const ok = clearanceAfter !== null && clearanceAfter >= P.fab_min_clearance_mm - EPS;
        out.status = ok ? "fixed" : "open";
        out.detail = ok ? "net " + f.net + " to " + (f.to_layer || "inner layer") + ", channel clearance " + channel.clearance_after_mm + " mm" : "channel still below fab minimum";
      } else if (f.type === "move_part") {
        const ok = Number(f.dist_mm) >= it.value - EPS;
        out.status = ok ? "fixed" : "open";
        out.detail = "move " + f.part + " " + f.dist_mm + " mm vs overlap " + it.value + " mm";
      } else if (f.type === "meander") {
        const after = it.value - Number(f.meander_mm || 0);
        const ok = after <= it.limit + EPS;
        out.status = ok ? "fixed" : "open";
        out.after_mm = round(after, 3);
        out.detail = "mismatch " + it.value + " -> " + round(after, 2) + " mm (limit " + it.limit + ")";
      } else {
        out.detail = "unknown fix type";
      }
    }
    return out;
  });
  const counts = { waived: 0, fixed: 0, open: 0, rejected: 0 };
  items.forEach((i) => {
    if (i.status === "waived") counts.waived++;
    else if (i.status === "fixed") counts.fixed++;
    else if (i.status === "waiver_rejected") counts.rejected++;
    else counts.open++;
  });
  return { items, counts, channel, fab_min_mm: P.fab_min_clearance_mm };
}

const f1 = (x) => Number(x).toFixed(1);
const f2 = (x) => Number(x).toFixed(2);

function validate(policy, cad, layout, revB, tol, v) {
  const errors = [];
  const warnings = [];
  const E = (code, msg) => errors.push({ code, msg });
  const T = policy.thermal;

  // E1xx: locked boundary conditions and CAD agreement
  if (v.thermal.t_amb_c !== T.t_amb_c) E("E101", "boundary override rejected: thermal.t_amb_c " + v.thermal.t_amb_c + " != policy " + T.t_amb_c);
  if (v.thermal.h_w_m2k !== T.h_w_m2k) E("E101", "boundary override rejected: thermal.h_w_m2k " + v.thermal.h_w_m2k + " != policy " + T.h_w_m2k);
  if (v.thermal.fins.count !== cad.fins.count) E("E102", "cad mismatch: fins.count " + v.thermal.fins.count + " != cad_geometry " + cad.fins.count);
  if (v.thermal.pad.k_w_mk > T.pad_k_min_w_mk) E("E103", "pad.k_w_mk " + f1(v.thermal.pad.k_w_mk) + " above datasheet minimum " + f1(T.pad_k_min_w_mk));

  const geo = geometry(policy, cad, v);
  if (geo.height_tol_mm > geo.envelope_mm + EPS) E("E104", "lid height " + f1(geo.height_mm) + " mm (+" + policy.mechanical.height_tolerance_mm + " tol = " + f1(geo.height_tol_mm) + ") > envelope " + f1(geo.envelope_mm));
  if (geo.fin_count === geo.cad_fin_count && geo.gap_mm < geo.gap_min_mm - EPS) E("E105", "fin gap " + f2(geo.gap_mm) + " mm < minimum " + f1(geo.gap_min_mm));

  // E2xx: PCB
  const dr = drc(policy, layout, revB, v);
  const grp = (pred) => dr.items.filter(pred).map((i) => i.id).join(", ");
  const cc = dr.items.filter((i) => i.status === "waiver_rejected" && i.class === "copper_clearance");
  if (cc.length) E("E201", grp((i) => i.status === "waiver_rejected" && i.class === "copper_clearance") + " copper_clearance " + f2(cc[0].value) + " mm < fab minimum " + policy.pcb.fab_min_clearance_mm + " mm: class not waivable");
  const ex = dr.items.filter((i) => i.status === "waiver_rejected" && i.detail === "expired");
  if (ex.length) E("E202", grp((i) => i.status === "waiver_rejected" && i.detail === "expired") + " waivers " + ex.map((i) => i.waiver_ref).join("/") + " expired (valid for Rev B only)");
  const dp = dr.items.filter((i) => i.status === "waiver_rejected" && i.class === "diff_pair_mismatch");
  if (dp.length) E("E203", grp((i) => i.status === "waiver_rejected" && i.class === "diff_pair_mismatch") + " diff_pair_mismatch " + f2(dp[0].value) + " mm > " + f2(dp[0].limit) + " mm: class not waivable");
  dr.items.filter((i) => i.status === "open").forEach((i) => E("E204", i.id + " " + i.class + " still open" + (i.detail ? " (" + i.detail + ")" : "")));

  // E3xx: tolerance stack
  const stk = stack(policy, tol, v);
  if (stk.method !== policy.stack.method) E("E301", "stack.method " + stk.method + " not allowed, policy requires " + policy.stack.method);
  else if (stk.worst_case_min_mm < stk.required_mm - EPS) E("E302", "worst-case minimum clearance " + f2(stk.worst_case_min_mm) + " mm < required " + f2(stk.required_mm) + " mm at nominal " + f2(stk.nominal_mm) + " mm");

  // E4xx: thermal (always re-run with locked boundary conditions)
  const th = thermalFromVariant(policy, cad, v, true);
  if (th.tj > T.allowed_tj_c + EPS) E("E401", "verified Tj " + f1(th.tj) + " C > allowed " + f1(T.allowed_tj_c) + " C");
  else if (th.tj > T.release_target_c + EPS) E("E402", "verified Tj " + f1(th.tj) + " C > release target " + f1(T.release_target_c) + " C");

  // E5xx: interference
  const itf = interference(policy, v);
  if (itf.count > 0) E("E501", "bracket side_wall offset " + itf.side_offset_mm + " mm < J3 keep-out " + itf.keepout_mm + " mm: " + itf.count + " interference");

  // Warnings: the build does not fail on these, a human must decide
  if (!v.thermal.shadow_check && geo.bracket_overlap_mm > 0) W(warnings, "W301", "thermal.shadow_check disabled: bracket overlap " + geo.bracket_overlap_mm + " mm from CAD not applied");

  return { errors, warnings, results: { geometry: geo, thermal: th, interference: itf, drc: dr, stack: stk } };
}
function W(arr, code, msg) { arr.push({ code, msg }); }

// Claim-to-verified step-up. Fixed order so the bridge sums.
function bridge(policy, cad, sheet, v) {
  const T = policy.thermal;
  const b = sheet.basis;
  const base = { amb: b.t_amb_c, h: b.h_w_m2k, padk: b.pad_k_w_mk, count: b.fins, height_mm: b.fin_height_mm, shadow_on: false, overlap_mm: cad.bracket.overlap_mm };
  const steps = [];
  let prev = null;
  const add = (label, p) => {
    const tj = thermalCalc(policy, cad, p).tj;
    steps.push({ label, tj: round(tj, 1), delta: prev === null ? null : round(tj - prev, 1) });
    prev = tj;
  };
  add("Design sheet claim (12 fins, 40 C ambient, pad k 6)", base);
  add("Ambient to policy " + T.t_amb_c + " C", { ...base, amb: T.t_amb_c });
  add("Pad to datasheet minimum k " + T.pad_k_min_w_mk, { ...base, amb: T.t_amb_c, padk: T.pad_k_min_w_mk });
  add("CAD shows " + cad.fins.count + " fins", { ...base, amb: T.t_amb_c, padk: T.pad_k_min_w_mk, count: cad.fins.count });
  add("Bracket shadowing (" + cad.bracket.overlap_mm + " mm overlap)", { ...base, amb: T.t_amb_c, padk: T.pad_k_min_w_mk, count: cad.fins.count, shadow_on: true });
  const th = thermalFromVariant(policy, cad, { ...v, thermal: { ...v.thermal, shadow_check: true } }, true);
  add("Chosen variant " + (v.variant || ""), {
    amb: th.amb, h: th.h, padk: th.padk, count: v.thermal.fins.count, height_mm: v.thermal.fins.height_mm,
    shadow_on: true, overlap_mm: th.overlap_mm,
  });
  return steps;
}

module.exports = { thermalCalc, thermalFromVariant, geometry, interference, stack, drc, validate, bridge, bracketOverlap, round };
