### 1. View Backend Step-by-Step Logs
[jobs.py](file:///d:/vCard-Cloud-Vision/backend/app/api/routes/jobs.py#L76-L125) (`PipelineTimer`) and [inngest_functions.py](file:///d:/vCard-Cloud-Vision/backend/app/inngest_functions.py) log every step (`PIPELINE START`, `STARTED`, `DONE`, `SKIPPED`, `FAILED`, `PIPELINE END`, plus OCR, Gemini, Groq, and S3 logs).

- **Stream live step logs (filtering out Uvicorn access noise and Inngest 5s heartbeats):**
  ```bash
  podman logs -f --tail 100 bizscan-backend 2>&1 | grep -vE '^(INFO:\s|.*- httpx - HTTP Request: (POST http://127\.0\.0\.1:8288/fn/register|GET http://127\.0\.0\.1:8288/v1/events/))'
  ```

- **Inspect every log line for a specific card job:**
  ```bash
  podman logs bizscan-backend 2>&1 | grep "job_<ID>"
  ```

---

### 2. Check Inngest Completion in the Terminal
- **Stream `bizscan-inngest` events live** (`bizscan/card.process`, `initializing fn`, `inngest/function.finished`, retries/failures):
  ```bash
  podman logs -f --tail 50 bizscan-inngest
  ```

- **Inspect a specific event's run status and output** (copy `<EVENT_ID>` from the `📡 Emitted Inngest event <EVENT_ID>` line in `bizscan-backend` logs):
  ```bash
  podman exec bizscan-backend python -c '
  import json, httpx
  r = httpx.get("http://127.0.0.1:8288/v1/events/<EVENT_ID>/runs", timeout=10)
  print(json.dumps(r.json(), indent=2))
  '
  ```

---

### 3. View the Inngest Web Dashboard (`http://localhost:8288`) via SSH Tunnel
Because [nginx.ip.conf](file:///d:/vCard-Cloud-Vision/deploy/podman/nginx.ip.conf) only exposes `80`/`443` and [README.md](file:///d:/vCard-Cloud-Vision/deploy/podman/README.md#L85) created `bizscan-pod` without publishing port `8288`, `8288` stays safely off the public IP (`38.9.62.75`).

1. **Check on `c2m2900` if `bizscan-inngest` is reachable on its pod bridge IP:**
   ```bash
   POD_IP=$(podman inspect -f '{{.NetworkSettings.IPAddress}}' bizscan-inngest)
   echo "Pod IP: $POD_IP"
   curl -sI "http://${POD_IP}:8288/" | head -n 5
   ```
2. **If `curl` returns `HTTP/1.1 200 OK` (or `307`/`302`), forward it over SSH from your Windows terminal:**
   ```powershell
   ssh -N -L 8288:<POD_IP>:8288 root@38.9.62.75
   ```
   Then open **`http://localhost:8288`** in your browser to see runs, step timelines, payloads, and completion status.
3. *(If `curl` gets `Connection refused` because `bizscan-inngest` bound only `127.0.0.1:8288` inside the pod netns, either use the Section 2 CLI commands for now, or the next time you recreate `bizscan-pod` add `-p 127.0.0.1:8288:8288` — never `0.0.0.0:8288` — and tunnel `ssh -N -L 8288:127.0.0.1:8288 root@38.9.62.75`.)*