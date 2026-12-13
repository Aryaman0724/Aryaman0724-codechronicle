import json
from datetime import datetime, timezone
import redis

EVENTS_CHANNEL = "codechronicle:events"


def publish_event(r: redis.Redis, event_type: str, payload: dict) -> int:
    message = {
        "type": event_type,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "data": payload,
    }
    return r.publish(EVENTS_CHANNEL, json.dumps(message))


def publish_job_stage(r: redis.Redis, job_id: str, repo_id: str, stage: str, progress_pct: int, error: str = "") -> int:
    return publish_event(
        r,
        "job_stage",
        {
            "job_id": job_id,
            "repo_id": repo_id,
            "stage": stage,
            "progress_pct": progress_pct,
            "error": error,
        },
    )


def publish_high_risk_commit(r: redis.Redis, repo_id: str, commit_sha: str, symbol_name: str, risk_score: float) -> int:
    return publish_event(
        r,
        "high_risk_commit",
        {
            "repo_id": repo_id,
            "commit_sha": commit_sha,
            "symbol_name": symbol_name,
            "risk_score": risk_score,
        },
    )


if __name__ == "__main__":
    from app.ingestion.job_queue import get_redis
    client = get_redis()
    pubsub = client.pubsub()
    pubsub.subscribe(EVENTS_CHANNEL)
    # Consume the subscribe confirmation message
    _ = pubsub.get_message(timeout=1.0)

    publish_job_stage(client, "job-1", "repo-1", "PARSING", 45)
    publish_high_risk_commit(client, "repo-1", "abc1234", "billing.charge_customer", 0.87)

    for _ in range(2):
        msg = pubsub.get_message(timeout=1.0)
        if msg and msg["type"] == "message":
            print("Received event:", msg["data"])
