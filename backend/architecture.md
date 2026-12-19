# Snow Triage — AWS Serverless Architecture

> **Infrastructure-recovery decision support for snowbound Himachal Pradesh**
> Built by **Team Black Pearl** for **WeMakeDevs x AWS Winter Hacks 2026**.

## 1. Design Philosophy

- **Pure-Python Core Optimizer, Thin AWS Layer:** The road-recovery optimization engine (`optimizer/`) is written in pure Python + NetworkX with zero AWS imports so it runs identically on a laptop, in CI (`pytest`), or inside AWS Lambda.
- **Immediate Integration Ready:** `POST /plan` calls `optimizer.run_plan(...)` when available and automatically falls back to a built-in graph connectivity + multi-hop bridge lookahead simulator so the frontend (`web/`) can integrate end-to-end immediately.
- **Ground-Truth Bulletin Ingestion with Amazon Bedrock:** Unstructured snow closure bulletins (HPSDMA SEOC situation reports, Border Roads Organisation notices, news updates) are archived to Amazon S3, grounded against the scenario's known road catalog (`R1`–`R22`), parsed into structured JSON road updates by **Amazon Bedrock (`amazon.nova-lite-v1:0`)**, and persisted to Amazon DynamoDB.

---

## 2. Architecture Diagram

### Mermaid Flowchart

```mermaid
flowchart LR
    User["Emergency Planner / Browser"] --> Web["React + Vite + MapLibre UI (AWS Amplify)"]
    Web -->|"HTTPS + CORS (*)"| APIGW["Amazon API Gateway (REST /prod)"]

    APIGW -->|"POST /plan"| PlanFn["Lambda: PlanFunction (Python 3.12)"]
    APIGW -->|"GET /scenarios"| ScenariosFn["Lambda: ScenariosFunction (Python 3.12)"]
    APIGW -->|"POST /parse-bulletin"| BulletinFn["Lambda: ParseBulletinFunction (Python 3.12)"]

    EB["Amazon EventBridge (rate: 1 hour)"] -->|"Scheduled Bulletin Check"| BulletinFn

    PlanFn -->|"Calls when present / built-in fallback"| Opt["Pure Python Graph Optimizer"]
    PlanFn -->|"GetItem"| DDB[("Amazon DynamoDB: SnowRecoveryScenarios")]
    ScenariosFn -->|"Scan / GetItem / Auto-Seed"| DDB

    BulletinFn -->|"PutObject / Inbox Poll"| S3[("Amazon S3: snow-closure-bulletins-<acct>-<region>")]
    BulletinFn -->|"Converse API (amazon.nova-lite-v1:0)"| Bedrock["Amazon Bedrock Runtime"]
    BulletinFn -->|"Update road status & clearance_hours"| DDB
```

### ASCII Diagram

```text
+---------------------------+        HTTPS (CORS *)        +----------------------------------+
| React + MapLibre Frontend | ---------------------------> |      Amazon API Gateway          |
| (web/ on AWS Amplify)     |                              |  POST /plan                      |
+---------------------------+                              |  GET  /scenarios                 |
                                                           |  POST /parse-bulletin            |
                                                           +---+------------+-------------+---+
                                                               |            |             |
                 +---------------------------------------------+            |             |
                 v                                                          v             v
+---------------------------------+                       +--------------------+   +----------------------------+
| Lambda: PlanFunction            |                       | Lambda:            |   | Lambda:                    |
| - Calls optimizer.run_plan()    |                       | ScenariosFunction  |   | ParseBulletinFunction      |
| - Built-in graph simulator      |                       | - Reads/auto-seeds |   | - Archives raw text to S3  |
+----------------+----------------+                       +---------+----------+   | - Invokes Bedrock Nova     |
                 |                                                  |              | - Updates DynamoDB edges   |
                 | GetItem                                          | Scan/Put     +---+-----------+----------+-+
                 v                                                  v                  |           |          ^
        +---------------------------------------------------------------+              |           |          |
        |       Amazon DynamoDB: SnowRecoveryScenarios (PAY_PER_REQ)    | <------------+           |          |
        +---------------------------------------------------------------+   PutItem                |          |
                                                                                                   v          |
                                  +---------------------------------------------------+    +-------+---+      |
                                  | Amazon S3: snow-closure-bulletins-<acct>-<region> |    | Bedrock   |      |
                                  | - bulletins/<scenario_id>/*.txt (audit archive)   |    | Nova Lite |      |
                                  | - inbox/ -> processed/ (hourly EventBridge poll)  |    +-----------+      |
                                  +------------------------^--------------------------+                       |
                                                           |                                                  |
                                                           +------ Amazon EventBridge (rate: 1 hour) ---------+
```

---

## 3. AWS Services & Responsibilities

| AWS Service | Resource / Identifier | Role in System |
|---|---|---|
| **Amazon API Gateway** | `SnowTriageApi` (`/prod`) | Exposes `POST /plan`, `GET /scenarios`, and `POST /parse-bulletin` with wildcard CORS (`*`) and `4XX`/`5XX` CORS gateway responses. |
| **AWS Lambda** | `PlanFunction`, `ScenariosFunction`, `ParseBulletinFunction` | Python 3.12 stateless compute (`256 MB`, `30s`/`60s` timeout). Thin wrappers around scenario storage, graph recovery simulation, and Bedrock parsing. |
| **Amazon DynamoDB** | `SnowRecoveryScenarios` (`PAY_PER_REQUEST`) | Stores regional road network graphs (`nodes`, `edges`, `villages`, `hospitals`, `supply`) keyed by `scenario_id`. Auto-seeds `himachal_dec18` if empty. |
| **Amazon S3** | `snow-closure-bulletins-${AccountId}-${Region}` | Encrypted (`AES256`), private-access-blocked bucket archiving raw bulletin texts under `bulletins/` and buffering automated ingest files under `inbox/`. |
| **Amazon Bedrock** | `amazon.nova-lite-v1:0` via `converse()` | Extracts structured `{road_id, status, clearance_hours, reason}` updates from unstructured snow bulletins, grounded against the scenario's road catalog. |
| **Amazon EventBridge** | `HourlyBulletinCheck` (`rate(1 hour)`) | Triggers `ParseBulletinFunction` every hour to process any unread `.txt` bulletins placed in `s3://<bucket>/inbox/` and archive them to `processed/`. |

---

## 4. API Contract Summary

### `GET /scenarios`
- Returns all saved scenarios (`{"scenarios": [...], "default_scenario_id": "himachal_dec18", "count": N, "seeded": bool}`).
- Automatically seeds the built-in `himachal_dec18` scenario (22 road corridors `R1`–`R22` across Manali, Atal Tunnel, Rohtang, Keylong, Pattan Valley, and Spiti) if DynamoDB is empty.
- Supports optional `?scenario_id=himachal_dec18` query filter.

### `POST /plan`
- Optional `clearance_hours_by_road` maps known road IDs to hours greater than zero and at most 168. Values apply only to the current simulation and are echoed in `meta.clearance_hours_by_road`. This does not change DynamoDB or the base network.
- **Input:** `{"scenario_id": "himachal_dec18", "closed_road_ids": [...], "crews": 3, "shift_hours": 24}`
- **Output:** Side-by-side comparison of:
  - `baseline`: Naive highway-first (`trunk` > `primary` > `secondary` > `tertiary`) clearance sequence.
  - `optimized`: Population-reconnected-per-crew-hour with multi-hop Dijkstra bridge lookahead, skipping zero-gain redundant passes once all reachable villages gain hospital + supply access.
- Both contain `steps[]` (`step`, `road_id`, `road_name`, `start_hour`, `end_hour`, `crews_used`, `newly_connected_pop`, `cumulative_connected_pop`) and `metrics` (`total_reconnected_pop`, `time_to_full_access_hrs`, `total_crew_hours`).

### `POST /parse-bulletin`
- **Input:** `{"bulletin_text": "...", "scenario_id": "himachal_dec18"}`
- **Pipeline:** Archive raw bulletin to S3 -> Call Bedrock `converse` (`amazon.nova-lite-v1:0`) -> Validate extracted `road_id`s against scenario catalog -> Update road `status` & `clearance_hours` in DynamoDB -> Return `{updates, closed_road_ids, s3_bucket, s3_key, summary}`.

---

## 5. Security, Reliability & Data Honesty

- **Least-Privilege IAM:** Each Lambda receives only the policies it needs (`PlanFunction`: DynamoDB Read; `ScenariosFunction`: DynamoDB CRUD; `ParseBulletinFunction`: DynamoDB CRUD + S3 CRUD on the bulletins bucket + `bedrock:InvokeModel` / `bedrock:InvokeModelWithResponseStream`).
- **DynamoDB Float Safety:** Shared `to_dynamodb()` / `from_dynamodb()` helpers convert Python `float`s to `Decimal` on write and back to `int`/`float` on read.
- **Data Honesty:** While road names and coordinates approximate real Himachal Pradesh corridors (`NH-03`, `NH-505`, `Atal Tunnel`, `Pattan Valley`), default village populations, clearance durations, and crew counts in `himachal_dec18` are **simulated assumptions** (`synthetic: true`) for decision-support demonstration, not official emergency-response figures.
