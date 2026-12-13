"use strict";
// Build gate: re-verifies the DESIGN_PARAMS variant with the locked policy values
// and writes generated/release-pack.json for the /release-pack and /release-note pages.
const fs = require("fs");
const path = require("path");
const engine = require("../lib/engine");
const { loadData } = require("../lib/load-data");

const OUT = path.join(__dirname, "..", "generated", "release-pack.json");
const f1 = (x) => Number(x).toFixed(1);
const f2 = (x) => Number(x).toFixed(2);

function write(obj) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(obj, null, 2));
}

(async () => {
  if (!process.env.DESIGN_PARAMS || !process.env.DESIGN_PARAMS.trim()) {
    console.log("[release-pack] DESIGN_PARAMS not set: release pack skipped");
    write({ status: "skipped", reason: "DESIGN_PARAMS was not set for this build" });
    return;
  }
  let v;
  try {
    v = JSON.parse(process.env.DESIGN_PARAMS);
  } catch (e) {
    console.log("ERROR E001 DESIGN_PARAMS is not valid JSON: " + e.message);
    console.log("Build failed with 1 error, 0 warnings.");
    process.exit(1);
  }
  const d = await loadData();
  const { policy, cad, layout, tol, revB, sheet } = d;
  console.log("[release-pack] policy locked: t_amb " + policy.thermal.t_amb_c + " C, h " + f1(policy.thermal.h_w_m2k) + ", pad basis " + policy.thermal.pad_k_basis);

  const res = engine.validate(policy, cad, layout, revB, tol, v);
  const nE = res.errors.length;
  const nW = res.warnings.length;
  const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");

  if (nE > 0) {
    res.errors.forEach((e) => console.log("ERROR " + e.code + " " + e.msg));
    res.warnings.forEach((w) => console.log("WARN  " + w.code + " " + w.msg));
    console.log("Build failed with " + plural(nE, "error") + ", " + plural(nW, "warning") + ".");
    process.exit(1);
  }

  res.warnings.forEach((w) => console.log("WARN  " + w.code + " " + w.msg));
  const r = res.results;
  const geo = r.geometry, th = r.thermal, itf = r.interference, dr = r.drc, stk = r.stack;
  const tolmm = policy.mechanical.height_tolerance_mm;
  console.log("[cad] fins " + geo.fin_count + " == cad_geometry " + geo.cad_fin_count + " OK; fin gap " + f2(geo.gap_mm) + " mm >= " + f1(geo.gap_min_mm) + " OK");
  console.log("[cad] lid height " + f1(geo.height_mm) + " mm (+" + tolmm + " tol = " + f1(geo.height_tol_mm) + ") <= " + f1(geo.envelope_mm) + " OK");
  console.log("[thermal] shadow_check " + (th.shadow_on ? "ON" : "OFF") + "; bracket lid overlap " + th.overlap_mm + " mm; shadow factor " + th.shadow.toFixed(3));
  console.log("[thermal] R_jc " + th.rjc.toFixed(3) + " R_pad " + th.rpad.toFixed(4) + " R_lid " + th.rlid.toFixed(3) + " R_sa " + th.rsa.toFixed(3) + " -> Tj " + f1(th.tj) + " C (allowed " + f1(policy.thermal.allowed_tj_c) + ", target " + f1(policy.thermal.release_target_c) + ") PASS");
  if (itf.mount === "side_wall") console.log("[interference] bracket side_wall offset " + itf.side_offset_mm + " mm >= J3 keep-out " + itf.keepout_mm + " mm: " + itf.count + " interferences PASS");
  else console.log("[interference] bracket on lid: J3 keep-out clear: " + itf.count + " interferences PASS");
  const waivedClasses = Array.from(new Set(dr.items.filter((i) => i.status === "waived").map((i) => i.class))).join(", ");
  console.log("[pcb] " + dr.items.length + " items: " + dr.counts.waived + " waived (" + (waivedClasses || "none") + "), " + dr.counts.fixed + " fixed, " + dr.counts.open + " open PASS");
  if (dr.channel.move_fix_id) {
    const n = dr.channel.traces_on_l1;
    console.log("[pcb] BGA channel after " + dr.channel.move_fix_id + ": " + (n === 1 ? "one trace" : n === 0 ? "no traces on L1" : n + " traces") + ", clearance " + (dr.channel.clearance_after_mm === null ? "n/a" : f2(dr.channel.clearance_after_mm)) + " mm >= " + policy.pcb.fab_min_clearance_mm + " mm PASS");
  }
  console.log("[stack] " + stk.method + " nominal " + f2(stk.nominal_mm) + " mm, min clearance " + f2(stk.worst_case_min_mm) + " mm >= " + f2(stk.required_mm) + " PASS");

  const steps = engine.bridge(policy, cad, sheet, v);
  const pack = {
    status: nW > 0 ? "built_with_warnings" : "ready",
    variant: v.variant,
    warnings: res.warnings,
    policy: {
      allowed_tj_c: policy.thermal.allowed_tj_c,
      release_target_c: policy.thermal.release_target_c,
      t_amb_c: policy.thermal.t_amb_c,
      h_w_m2k: policy.thermal.h_w_m2k,
    },
    thermal: th, geometry: geo, interference: itf, drc: dr, stack: stk,
    bridge: steps, claimed: sheet, note: process.env.REVIEW_NOTE || "",
  };
  write(pack);
  console.log("[release-pack] built /release-pack (" + plural(nE, "error") + ", " + plural(nW, "warning") + ")");
})().catch((e) => {
  console.log("ERROR E000 " + e.message);
  process.exit(1);
});
