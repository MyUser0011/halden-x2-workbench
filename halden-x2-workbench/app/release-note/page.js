import { readPack } from "../../lib/pack";
export const dynamic = "force-static";
export default function ReleaseNote() {
  const p = readPack();
  return (
    <div className="card">
      <h2>Release note</h2>
      {p.status === "skipped" ? <p>{p.reason}</p> : <p className="muted">Variant {p.variant}, status {p.status}.</p>}
      <pre style={{ whiteSpace: "pre-wrap" }}>{p.note || "REVIEW_NOTE is empty."}</pre>
    </div>
  );
}
