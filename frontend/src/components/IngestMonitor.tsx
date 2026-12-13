import { useEffect, useState } from "react";
import { codechronicleApi, type IngestJobStatus } from "../api/codechronicle";

interface IngestMonitorProps {
  defaultRepoId: string;
  onStatusMessage: (msg: string) => void;
  onErrorMessage: (msg: string) => void;
}

interface TrackedJob {
  jobId: string;
  repoId: string;
  commitSha: string;
  created: boolean;
  stage: string;
}

const PIPELINE_STAGES = ["QUEUED", "CLONING", "PARSING", "GRAPHING", "EMBEDDING", "READY"];

export function IngestMonitor({
  defaultRepoId,
  onStatusMessage,
  onErrorMessage,
}: IngestMonitorProps) {
  const [ingestRepo, setIngestRepo] = useState(defaultRepoId);
  const [commitSha, setCommitSha] = useState("HEAD");
  const [jobIdInput, setJobIdInput] = useState("");
  const [autoPoll, setAutoPoll] = useState(true);
  const [loading, setLoading] = useState(false);
  const [jobStatus, setJobStatus] = useState<IngestJobStatus | null>(null);
  const [recentJobs, setRecentJobs] = useState<TrackedJob[]>([]);
  const [showRaw, setShowRaw] = useState(false);

  async function fetchJobStatus(targetJobId: string, quiet = false) {
    if (!targetJobId.trim()) return;
    if (!quiet) setLoading(true);
    try {
      const data = await codechronicleApi.getJobStatus(targetJobId.trim());
      setJobStatus(data);
      const stage = data.stage || "UNKNOWN";
      setRecentJobs((prev) =>
        prev.map((j) => (j.jobId === targetJobId ? { ...j, stage } : j))
      );
      if (!quiet) {
        onStatusMessage(`Job ${targetJobId.slice(0, 8)}… is ${stage}.`);
        onErrorMessage("");
      }
      if (stage === "READY" || stage === "FAILED") {
        setAutoPoll(false);
      }
    } catch (err) {
      if (!quiet) {
        onErrorMessage((err as Error).message);
      }
    } finally {
      if (!quiet) setLoading(false);
    }
  }

  async function handleTriggerIngest() {
    onErrorMessage("");
    setLoading(true);
    try {
      const res = await codechronicleApi.triggerIngest(ingestRepo.trim(), commitSha.trim());
      setJobIdInput(res.job_id);
      setRecentJobs((prev) => [
        {
          jobId: res.job_id,
          repoId: ingestRepo.trim(),
          commitSha: commitSha.trim(),
          created: res.created,
          stage: res.stage,
        },
        ...prev.filter((j) => j.jobId !== res.job_id).slice(0, 7),
      ]);
      onStatusMessage(
        res.created
          ? `Enqueued ingest job ${res.job_id} (${res.stage}).`
          : `Deduplicated: attached to existing job ${res.job_id} (${res.stage}).`
      );
      await fetchJobStatus(res.job_id, true);
    } catch (err) {
      onErrorMessage((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!autoPoll || !jobIdInput.trim()) return;
    const stage = jobStatus?.stage;
    if (stage === "READY" || stage === "FAILED") return;

    const timer = window.setInterval(() => {
      void fetchJobStatus(jobIdInput, true);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [autoPoll, jobIdInput, jobStatus?.stage]);

  const currentStage = jobStatus?.stage ?? "";
  const activeIdx = PIPELINE_STAGES.indexOf(currentStage);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="cc-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <div>
            <h3 style={{ fontSize: 16 }}>Repository Ingestion & Redis Job Monitor</h3>
            <p className="cc-subtitle">
              Trigger <code>POST /ingest</code> and inspect live worker stage transitions via <code>GET /jobs/&#123;job_id&#125;</code>
            </p>
          </div>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={autoPoll}
              onChange={(e) => setAutoPoll(e.target.checked)}
            />
            Auto-poll every 2s
          </label>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr auto", gap: 10, alignItems: "end" }}>
          <label className="cc-field">
            Repo ID or Git Remote URL
            <input
              value={ingestRepo}
              onChange={(e) => setIngestRepo(e.target.value)}
              placeholder="UUID, local path, or https://github.com/..."
            />
          </label>
          <label className="cc-field">
            Commit SHA / Ref
            <input
              value={commitSha}
              onChange={(e) => setCommitSha(e.target.value)}
              placeholder="HEAD or 4+ char SHA"
            />
          </label>
          <button
            type="button"
            className="primary"
            disabled={loading || !ingestRepo.trim() || commitSha.trim().length < 4}
            onClick={() => void handleTriggerIngest()}
          >
            {loading ? "Working..." : "Trigger Ingest"}
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "2fr auto auto", gap: 10, alignItems: "end", marginTop: 12 }}>
          <label className="cc-field">
            Inspect Job ID
            <input
              value={jobIdInput}
              onChange={(e) => setJobIdInput(e.target.value)}
              placeholder="Paste job UUID..."
            />
          </label>
          <button
            type="button"
            disabled={loading || !jobIdInput.trim()}
            onClick={() => void fetchJobStatus(jobIdInput, false)}
          >
            Refresh Status
          </button>
          <button type="button" onClick={() => setShowRaw((v) => !v)} disabled={!jobStatus}>
            {showRaw ? "Hide Raw Hash" : "Show Raw Hash"}
          </button>
        </div>
      </div>

      {jobStatus && (
        <div className="cc-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong style={{ color: "var(--text-h)" }}>Job</strong>
              <code>{jobStatus.id || jobIdInput}</code>
              <span
                className={`cc-badge ${
                  currentStage === "READY"
                    ? "ok"
                    : currentStage === "FAILED"
                    ? "danger"
                    : "cyan"
                }`}
              >
                {currentStage || "UNKNOWN"}
              </span>
            </div>
            <div style={{ fontSize: 12 }}>
              Attempts: <strong>{jobStatus.attempts ?? "0"}</strong> / {jobStatus.max_retries ?? "3"}
            </div>
          </div>

          <div className="cc-stage-track">
            {PIPELINE_STAGES.map((stage, idx) => {
              let cls = "cc-stage-step";
              if (currentStage === "FAILED") {
                cls += idx === 0 ? " failed" : "";
              } else if (currentStage === "READY" || (activeIdx >= 0 && idx < activeIdx)) {
                cls += " done";
              } else if (idx === activeIdx) {
                cls += " active";
              }
              return (
                <div key={stage} className={cls}>
                  {stage}
                </div>
              );
            })}
          </div>

          {jobStatus.error && (
            <div className="cc-status-banner err" style={{ marginBottom: 0 }}>
              <span>Worker Error: {jobStatus.error}</span>
            </div>
          )}

          {showRaw && (
            <pre className="cc-pre" style={{ marginTop: 10 }}>
              {JSON.stringify(jobStatus, null, 2)}
            </pre>
          )}
        </div>
      )}

      {recentJobs.length > 0 && (
        <div className="cc-card">
          <h4 style={{ fontSize: 13.5, marginBottom: 8 }}>Recent Session Jobs</h4>
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Job ID</th>
                  <th>Repo</th>
                  <th>Ref</th>
                  <th>Deduplication</th>
                  <th>Stage</th>
                </tr>
              </thead>
              <tbody>
                {recentJobs.map((j) => (
                  <tr
                    key={j.jobId}
                    className={jobIdInput === j.jobId ? "selected" : ""}
                    onClick={() => {
                      setJobIdInput(j.jobId);
                      void fetchJobStatus(j.jobId, false);
                    }}
                  >
                    <td><code>{j.jobId.slice(0, 12)}…</code></td>
                    <td><code>{j.repoId}</code></td>
                    <td><code>{j.commitSha}</code></td>
                    <td>{j.created ? "New job" : "Reused"}</td>
                    <td>
                      <span className={`cc-badge ${j.stage === "READY" ? "ok" : j.stage === "FAILED" ? "danger" : "cyan"}`}>
                        {j.stage}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

