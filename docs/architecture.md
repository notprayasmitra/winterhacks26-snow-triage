# Architecture

Snow Triage is a pure-Python planning core with a thin AWS layer. The same `optimizer/` code runs in pytest, in
the simulation, and inside Lambda (as a layer). Detailed AWS resource notes and `curl` examples are in
[`backend/architecture.md`](../backend/architecture.md).

```mermaid
flowchart LR
    subgraph Offline["Offline data (local)"]
        GEE["Google Earth Engine<br/>ERA5-Land snowfall"] -->|gee/export_snowfall.py| CSV["data/raw/snowfall/*.csv<br/>6-hourly, 5 regions"]
        CSV --> SIM["simulation/<br/>storm catalogue, closure scenarios,<br/>baseline vs optimised"]
        SIM --> FIG["Results table +<br/>docs/img/comparison.png"]
    end

    User["Planner (browser)"] --> Web["web/: React + MapLibre<br/>(AWS Amplify)"]
    Web -->|map tiles| LOC["Amazon Location Service<br/>(API key)"]
    Web -->|HTTPS| APIGW["Amazon API Gateway"]

    APIGW -->|POST /plan| Plan["Lambda: plan"]
    APIGW -->|GET /scenarios| Scen["Lambda: scenarios"]
    APIGW -->|POST /parse-bulletin| Bull["Lambda: parse-bulletin"]
    EB["Amazon EventBridge<br/>hourly"] --> Bull

    Plan --> OPT["optimizer/ (Lambda layer)<br/>greedy gain per crew-hour + lookahead"]
    SIM --> OPT
    Plan --> DDB[("Amazon DynamoDB<br/>scenarios")]
    Scen --> DDB
    Bull -->|raw text| S3[("Amazon S3<br/>bulletins")]
    Bull -->|Converse| BR["Amazon Bedrock<br/>Nova Lite"]
    Bull -->|road status, clearance hours| DDB
```

## The optimiser (`optimizer/`)
1. **Contract** the network: every group of roads that stays open is merged into one block (union-find), so only
   the closed roads remain as edges between blocks.
2. **Access**: a block is *served* if, over open roads, it reaches a hospital **and** a supply centre.
3. **Simulate crews over time**. Whenever a crew is free, the policy picks the next job:
   - *Baselines*: the order roads appear in the report, or most important road class first.
   - *Optimised*: candidate moves are single roads plus **lookahead bundles**, the cheapest set of closed roads
     linking each cut-off village to the served area (cheapest path where open roads cost 0 and closed roads cost
     their crew-hours). Each move's gain is computed exactly; the move with the most newly served people per
     crew-hour wins. Bundles that cannot finish before the horizon are skipped; roads that help nobody are deferred.
4. **Metrics**: people with access over time (area under the curve), mean hours until a cut-off village reaches a
   hospital, hours to full access, crew-hours.

## Request flow for `POST /plan`
`{scenario_id, closed_road_ids, crews, shift_hours}` -> load the scenario from DynamoDB (or the built-in default)
-> `optimizer.run_plan(...)` -> `{baseline, optimized, comparison, meta}`, each plan with `steps` (road, start and
end hour, people reconnected, villages, reason), `metrics` and `timeline`. If the optimiser cannot be imported, the
handler falls back to its built-in simulator and says so in `meta.engine`.

## AWS services used
API Gateway, Lambda (Python 3.12, plus an optimiser layer), DynamoDB, S3, EventBridge, Bedrock (Nova Lite),
Amazon Location Service, Amplify (web hosting), all defined in `backend/template.yaml` except Amplify. Built and
invoked locally with the AWS SAM CLI; deployment is a single `sam deploy`.
