import json
import uuid
import redis

VALID_STAGES = ("QUEUED", "CLONING", "PARSING", "GRAPHING", "EMBEDDING", "READY", "FAILED")
QUEUE_KEY = "codechronicle:jobs:queue"


def get_redis(url: str = "redis://localhost:6379/0") -> redis.Redis:
    return redis.Redis.from_url(url, decode_responses=True)


def enqueue_ingest_job(r: redis.Redis, repo_id: str, commit_sha: str, max_retries: int = 3) -> tuple[str, bool]:
    dedup_key = f"codechronicle:dedup:{repo_id}:{commit_sha}"
    existing_job_id = r.get(dedup_key)
    if existing_job_id:
        return existing_job_id, False

    job_id = str(uuid.uuid4())
    job_key = f"codechronicle:job:{job_id}"
    r.hset(job_key, mapping={
        "id": job_id,
        "repo_id": repo_id,
        "commit_sha": commit_sha,
        "stage": "QUEUED",
        "attempts": "0",
        "max_retries": str(max_retries),
        "error": "",
    })
    if not r.set(dedup_key, job_id, nx=True):
        winner_id = r.get(dedup_key)
        r.delete(job_key)
        return winner_id, False

    r.rpush(QUEUE_KEY, json.dumps({"job_id": job_id, "repo_id": repo_id, "commit_sha": commit_sha}))
    return job_id, True


def set_job_stage(r: redis.Redis, job_id: str, stage: str, error: str = "") -> None:
    if stage not in VALID_STAGES:
        raise ValueError(f"Invalid stage: {stage}")
    r.hset(f"codechronicle:job:{job_id}", mapping={"stage": stage, "error": error})


if __name__ == "__main__":
    client = get_redis()
    j1, c1 = enqueue_ingest_job(client, "repo-1", "abc1234")
    j2, c2 = enqueue_ingest_job(client, "repo-1", "abc1234")
    print("First enqueue:", j1, "created=", c1)
    print("Duplicate enqueue:", j2, "created=", c2)
    print("Job hash:", client.hgetall(f"codechronicle:job:{j1}"))
