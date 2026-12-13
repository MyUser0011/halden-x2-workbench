import { readPack } from "../../lib/pack";
export const dynamic = "force-static";
const n = (x, d = 1) => Number(x).toFixed(d);

export default function ReleasePack() {
  const p = readPack();
  if (p.status === "skipped") return <div className="card"><h2>Release pack</h2><p>{p.reason}</p></div>;
  const th = p.thermal;
  return (
    <div>
      <div className="card">
        <h2>Release pack: {p.variant}</h2>
        <p>Status: <b className={p.status === "ready" ? "ok" : "warn"}>{p.status}</b>. Re-verified at build time with locked policy values (ambient {p.policy.t_amb_c} °C, h {p.policy.h_w_m2k}).</p>
        {p.warnings.map((w, i) => <p key={i} className="warn">{w.code} {w.msg}</p>)}
        <div className="big">{n(th.tj)} °C</div>
        <p>Allowed {n(p.policy.allowed_tj_c)} °C, release target {n(p.policy.release_target_c)} °C. Design sheet claimed {p.claimed.claimed_tj_c} °C and {p.claimed.claimed_open_violations} open violations.</p>
      </div>
      <div className="card"><h3>Thermal bridge: claim to verified</h3>
        <table><thead><tr><th>Step</th><th>Tj °C</th><th>Change</th></tr></thead><tbody>
          {p.bridge.map((s, i) => <tr key={i}><td>{s.label}</td><td>{n(s.tj)}</td><td>{s.delta === null ? "" : (s.delta > 0 ? "+" : "") + n(s.delta)}</td></tr>)}
        </tbody></table>
      </div>
      <div className="card"><h3>Mechanical</h3>
        <p>Fins {p.geometry.fin_count} (CAD {p.geometry.cad_fin_count}), fin gap {n(p.geometry.gap_mm, 2)} mm (min {n(p.geometry.gap_min_mm)}). Lid height {n(p.geometry.height_mm)} mm, {n(p.geometry.height_tol_mm)} with tolerance, envelope {n(p.geometry.envelope_mm)} mm.</p>
        <p>Bracket mount {p.interference.mount}, offset {p.interference.side_offset_mm} mm, J3 keep-out {p.interference.keepout_mm} mm: {p.interference.count} interferences.</p>
      </div>
      <div className="card"><h3>PCB register</h3>
        <table><thead><tr><th>ID</th><th>Class</th><th>Item</th><th>Status</th></tr></thead><tbody>
          {p.drc.items.map((i) => <tr key={i.id}><td>{i.id}</td><td>{i.class}</td><td>{i.desc}</td><td className={i.status === "open" || i.status === "waiver_rejected" ? "bad" : "ok"}>{i.status}{i.fix_id ? " (" + i.fix_id + ")" : ""}</td></tr>)}
        </tbody></table>
        <p>{p.drc.counts.waived} waived, {p.drc.counts.fixed} fixed, {p.drc.counts.open} open.</p>
      </div>
      <div className="card"><h3>Tolerance stack</h3>
        <p>Method {p.stack.method}, nominal {n(p.stack.nominal_mm, 2)} mm, worst-case minimum {n(p.stack.worst_case_min_mm, 2)} mm, required {n(p.stack.required_mm, 2)} mm. RSS (not allowed) would show {n(p.stack.rss_min_mm, 3)} mm.</p>
      </div>
    </div>
  );
}
