import { useMemo, useState } from "react";
import type { CrimeSceneCommit } from "../api/codechronicle";

interface CommitTimelineProps {
  commits: CrimeSceneCommit[];
  selectedNodeId: string | null;
  onSelectCommit: (sha: string) => void;
}

export function CommitTimeline({
  commits,
  selectedNodeId,
  onSelectCommit,
}: CommitTimelineProps) {
  const [authorFilter, setAuthorFilter] = useState<string>("all");

  const authors = useMemo(() => {
    const set = new Set<string>();
    for (const c of commits) {
      if (c.author) set.add(c.author);
    }
    return Array.from(set).sort();
  }, [commits]);

  const sortedCommits = useMemo(() => {
    const filtered =
      authorFilter === "all" ? commits : commits.filter((c) => c.author === authorFilter);
    return [...filtered].sort(
      (a, b) => new Date(a.committed_at).getTime() - new Date(b.committed_at).getTime()
    );
  }, [commits, authorFilter]);

  const stats = useMemo(() => {
    if (sortedCommits.length === 0) {
      return { maxChurn: 1, avgChurn: 0, totalAdded: 0, totalDeleted: 0, spikeSha: "" };
    }
    let maxChurn = 1;
    let sumChurn = 0;
    let totalAdded = 0;
    let totalDeleted = 0;
    let spikeSha = sortedCommits[0].sha;
    let highest = -1;

    for (const c of sortedCommits) {
      sumChurn += c.churn;
      totalAdded += c.lines_added;
      totalDeleted += c.lines_deleted;
      if (c.churn > highest) {
        highest = c.churn;
        spikeSha = c.sha;
      }
      maxChurn = Math.max(maxChurn, c.churn);
    }
    return {
      maxChurn,
      avgChurn: sumChurn / sortedCommits.length,
      totalAdded,
      totalDeleted,
      spikeSha,
    };
  }, [sortedCommits]);

  if (commits.length === 0) {
    return null;
  }

  return (
    <div className="cc-card" style={{ marginBottom: 12 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          marginBottom: 10,
        }}
      >
        <div>
          <h3 style={{ fontSize: 15 }}>Chronological Commit Churn Timeline</h3>
          <div style={{ fontSize: 12, marginTop: 2 }}>
            {sortedCommits.length} commit(s) ·{" "}
            <span style={{ color: "var(--ok)" }}>+{stats.totalAdded} added</span> /{" "}
            <span style={{ color: "var(--danger)" }}>-{stats.totalDeleted} deleted</span> · Peak spike:{" "}
            <code>{stats.spikeSha.slice(0, 7)}</code>
          </div>
        </div>

        <div className="cc-toolbar-group">
          <button
            type="button"
            className={authorFilter === "all" ? "active-pill" : ""}
            onClick={() => setAuthorFilter("all")}
          >
            All Authors
          </button>
          {authors.map((a) => (
            <button
              key={a}
              type="button"
              className={authorFilter === a ? "active-pill" : ""}
              onClick={() => setAuthorFilter(a)}
            >
              @{a}
            </button>
          ))}
        </div>
      </div>

      <div className="cc-timeline-bars">
        {sortedCommits.map((c) => {
          const isSelected = selectedNodeId === `commit:${c.sha}`;
          const isSpike = c.churn >= Math.max(20, stats.avgChurn * 1.5);
          const barTotalPx = Math.max(10, Math.round((c.churn / stats.maxChurn) * 96));
          const addRatio = c.churn > 0 ? c.lines_added / c.churn : 0.5;
          const addPx = Math.round(barTotalPx * addRatio);
          const delPx = Math.max(0, barTotalPx - addPx);
          const shortDate = c.committed_at.slice(5, 10);

          return (
            <div
              key={`${c.sha}-${c.committed_at}`}
              className={`cc-timeline-col ${isSelected ? "selected" : ""}`}
              title={`${c.sha}\n${c.author} · ${c.committed_at}\n+${c.lines_added} / -${c.lines_deleted} (churn ${c.churn})`}
              onClick={() => onSelectCommit(c.sha)}
            >
              <span
                className={`cc-badge ${isSpike ? "danger" : ""}`}
                style={{ fontSize: 10 }}
              >
                {c.churn}
              </span>
              <div
                style={{
                  width: 24,
                  height: 100,
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "flex-end",
                  gap: 1,
                }}
              >
                {delPx > 0 && (
                  <div
                    style={{
                      height: delPx,
                      background: "#f43f5e",
                      borderRadius: "4px 4px 1px 1px",
                    }}
                  />
                )}
                {addPx > 0 && (
                  <div
                    style={{
                      height: addPx,
                      background: "#10b981",
                      borderRadius: delPx > 0 ? "1px 1px 4px 4px" : "4px",
                    }}
                  />
                )}
              </div>
              <code style={{ fontSize: 10.5 }}>{c.sha.slice(0, 7)}</code>
              <span style={{ fontSize: 10, color: "var(--text)" }}>{shortDate}</span>
              <span style={{ fontSize: 10, color: "var(--cyan)" }}>@{c.author}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

