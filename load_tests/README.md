# Apache JMeter Production Load Testing Guide — BizScan

This guide outlines how to execute production-grade load testing on **vCard-Cloud-Vision / BizScan** using **Apache JMeter**.

The test plan is pre-configured in [`load_tests/bizscan_production_load_test.jmx`](file:///d:/vCard-Cloud-Vision/load_tests/bizscan_production_load_test.jmx).

---

## 1. Test Architecture Overview

The JMeter test plan simulates realistic production traffic by dividing virtual users into two concurrent Thread Groups:

```mermaid
graph TD
    A[JMeter Load Engine] --> B[Thread Group 1: Read & Browse Traffic (80%)]
    A --> C[Thread Group 2: Image Upload & Ingestion (20%)]
    
    B --> B1[GET /api/v1/contacts/dashboard/stats]
    B --> B2[GET /api/v1/contacts?skip=0&limit=50]
    B --> B3[GET /api/v1/contacts/starred]
    
    C --> C1["POST /api/v1/card-jobs (Multipart Card Upload)"]
    C1 -->|JSON Extractor| C2[Extract created job_id]
    C2 --> C3["GET /api/v1/card-jobs/{id} (Poll Processing Status)"]
    C --> C4["POST /api/v1/card-jobs/snapshot (Camera Snapshot)"]
```

### Dynamic Features in this Test Plan:
* **Dynamic Parameter Overrides**: Target host, port, protocol, users, ramp-up, and tokens can be set directly via CLI flags (`-J`).
* **Multipart Image Upload**: Uploads actual card images using the bundled [`load_tests/sample_card.jpg`](file:///d:/vCard-Cloud-Vision/load_tests/sample_card.jpg).
* **Correlation**: Dynamically extracts `job_id` from the upload response (`$.job_id`) and polls its status on the subsequent request.
* **Realistic Think Times**: Gaussian random timers simulate real human reading pauses (2–5 seconds).

---

## 2. Prerequisites

1. **Java Runtime**: Java 8, 11, 17, or 21 installed (`java -version`).
2. **Apache JMeter**: Download the binary zip/tgz from [jmeter.apache.org](https://jmeter.apache.org/download_jmeter.cgi) and extract it.
   * Add the `bin/` directory to your `PATH` (or run `./bin/jmeter` directly).

---

## 3. How to Run

### Mode A: Production Non-GUI Mode (RECOMMENDED)
> [!IMPORTANT]
> Always run load tests in **Non-GUI Mode** (`-n`) for accurate production benchmarking. The JMeter GUI consumes significant CPU and will skew your latency measurements.

Run the following command from the project root:

```bash
jmeter -n \
  -t load_tests/bizscan_production_load_test.jmx \
  -l load_tests/results.jtl \
  -e -o load_tests/html_report \
  -Jhost=api.yourproductiondomain.com \
  -Jport=443 \
  -Jprotocol=https \
  -Jtoken="YOUR_PRODUCTION_JWT_TOKEN" \
  -Jusers_read=50 \
  -Jusers_upload=10 \
  -Jrampup=20 \
  -Jduration=300
```

#### Windows PowerShell:
```powershell
jmeter -n `
  -t load_tests\bizscan_production_load_test.jmx `
  -l load_tests\results.jtl `
  -e -o load_tests\html_report `
  -Jhost=api.yourproductiondomain.com `
  -Jport=443 `
  -Jprotocol=https `
  -Jtoken="YOUR_PRODUCTION_JWT_TOKEN" `
  -Jusers_read=50 `
  -Jusers_upload=10 `
  -Jrampup=20 `
  -Jduration=300
```

---

### Mode B: Local Development / Staging Quick Run
To run against a local backend (`http://localhost:8000`):
```bash
jmeter -n \
  -t load_tests/bizscan_production_load_test.jmx \
  -l load_tests/results.jtl \
  -e -o load_tests/html_report \
  -Jhost=127.0.0.1 \
  -Jport=8000 \
  -Jprotocol=http \
  -Jusers_read=20 \
  -Jusers_upload=5 \
  -Jrampup=5 \
  -Jduration=60
```

---

### Mode C: GUI Mode (For Inspecting & Debugging)
To open the test plan in the JMeter visual interface:
```bash
jmeter -t load_tests/bizscan_production_load_test.jmx
```
In the GUI:
1. Click on **BizScan Production Load Test** at the top.
2. Edit the **User Defined Variables** (`HOST`, `PORT`, `PROTOCOL`, `AUTH_TOKEN`) as needed.
3. Enable **View Results Tree** to inspect request/response payloads.
4. Click the green **Play** button to run.

---

## 4. CLI Parameters Reference (`-J<param>=<value>`)

You can customize any variable without editing the `.jmx` file:

| Parameter | Default Value | Description | Example |
| :--- | :--- | :--- | :--- |
| **`host`** | `localhost` | Production API domain or IP | `-Jhost=api.bizscan.com` |
| **`port`** | `8000` | Port (`443` for HTTPS, `80` for HTTP) | `-Jport=443` |
| **`protocol`** | `http` | Transport protocol (`https` or `http`) | `-Jprotocol=https` |
| **`token`** | *(Default dev token)* | User Bearer JWT Token | `-Jtoken="eyJhbGci..."` |
| **`users_read`** | `40` | Concurrent users reading/browsing | `-Jusers_read=100` |
| **`users_upload`** | `10` | Concurrent users uploading cards | `-Jusers_upload=20` |
| **`rampup`** | `15` | Ramp-up period in seconds | `-Jrampup=30` |
| **`duration`** | `300` | Duration of test in seconds (300s = 5m) | `-Jduration=600` |
| **`image_path`** | `load_tests/sample_card.jpg` | Path to sample card image | `-Jimage_path="custom.jpg"` |

---

## 5. Automated HTML Report Analysis

When running with `-e -o load_tests/html_report`, JMeter automatically compiles an interactive dashboard:

Open in browser:
👉 **`load_tests/html_report/index.html`**

Key charts to review:
1. **APDEX (Application Performance Index)**: Target score should be **> 0.90**.
2. **Response Times Percentiles**:
   * **p90 / p95**: Target `< 200 ms` for `GET /api/v1/contacts` and `GET /api/v1/contacts/dashboard/stats`.
   * **p95 for Upload**: Target `< 800 ms` for `POST /api/v1/card-jobs` (uploading a 2MB image).
3. **Throughput (Transactions/s)**: Total sustained requests per second handled by your server.
4. **Error Percentage**: Must be **0.00%** (HTTP 200 on all samplers).

---

## 6. Production Tuning Checklist

Before running tests with 100+ concurrent users against production:

1. **Uvicorn / Gunicorn Workers**:
   Ensure your backend process is running with multiple workers to utilize all CPU cores:
   ```bash
   uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 4
   ```
2. **Reverse Proxy (Nginx)**:
   Ensure `client_max_body_size` allows card uploads without 413 errors:
   ```nginx
   client_max_body_size 25M;
   keepalive_timeout 65;
   ```
3. **MongoDB Connection Pool**:
   In `backend/app/db/database.py`, verify `maxPoolSize` is set appropriately (e.g., `maxPoolSize=100`).
4. **Downstream AI Protection (`Inngest`)**:
   FastAPI ingests and queues card uploads in **~50ms**, and Inngest throttles background AI execution via `INNGEST_CONCURRENCY_LIMIT=2` (or `5`). This protects your Google Gemini and Cloud Vision quotas from rate limits while your server absorbs high-volume traffic.
