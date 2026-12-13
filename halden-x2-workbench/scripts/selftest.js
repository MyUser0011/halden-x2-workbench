"use strict";
// Quick regression test of the engine against the numbers in the answer key.
const e = require("../lib/engine");
const fs = require("fs");
const d = JSON.parse(fs.readFileSync(__dirname + "/../data/edge-config.json", "utf8"));
const draft = JSON.parse(fs.readFileSync(__dirname + "/../data/design-params.draft.json", "utf8"));
const keyPath = process.env.ANSWER_KEY || __dirname + "/../data/design-params.final.json";
if (!fs.existsSync(keyPath)) { console.log("Answer key not present: set ANSWER_KEY=<path> to run the redesign tests. Draft-only checks follow."); const dd = e.validate(d.release_policy, d.cad_geometry, d.pcb_layout, d.rev_b_waivers, d.tolerance_data, draft); console.log((dd.errors.length === 7 ? "PASS" : "FAIL") + " draft fails with 7 errors"); process.exit(dd.errors.length === 7 ? 0 : 1); }
const final = JSON.parse(fs.readFileSync(keyPath, "utf8"));
const P = d.release_policy, C = d.cad_geometry;
let fail = 0;
const eq = (name, a, b, tol = 0.051) => { const ok = Math.abs(a - b) <= tol; if (!ok) fail++; console.log((ok ? "PASS " : "FAIL ") + name + " got " + a.toFixed(3) + " want " + b); };
eq("sheet claim", e.thermalFromVariant(P, C, draft, false).tj, 83.2);
eq("final Tj", e.thermalFromVariant(P, C, final, true).tj, 91.8);
const trap = JSON.parse(JSON.stringify(final)); trap.mechanical.bracket = { mount: "lid_top" }; trap.thermal.shadow_check = true;
eq("shadow on, bracket not moved", e.thermalFromVariant(P, C, trap, true).tj, 98.1);
trap.thermal.shadow_check = false; eq("shadow off false pass", e.thermalFromVariant(P, C, trap, true).tj, 91.8);
const h14 = JSON.parse(JSON.stringify(final)); h14.thermal.fins.height_mm = 14;
eq("H14 height with tol", e.geometry(P, C, h14).height_tol_mm, 18.3);
eq("stack worst case 0.60", e.stack(P, d.tolerance_data, draft).worst_case_min_mm, 0.15, 1e-6);
eq("stack rss 0.60", e.stack(P, d.tolerance_data, draft).rss_min_mm, 0.331, 0.001);
eq("stack worst case 0.70", e.stack(P, d.tolerance_data, final).worst_case_min_mm, 0.25, 1e-6);
eq("draft errors", e.validate(P, C, d.pcb_layout, d.rev_b_waivers, d.tolerance_data, draft).errors.length, 7, 0);
eq("final errors", e.validate(P, C, d.pcb_layout, d.rev_b_waivers, d.tolerance_data, final).errors.length, 0, 0);
process.exit(fail ? 1 : 0);
