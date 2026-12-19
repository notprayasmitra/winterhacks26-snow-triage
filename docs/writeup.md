# Snow Triage: which snowed-in road do we clear first?

## The problem
Every winter, western disturbances bury the high roads of Himachal Pradesh. In late February 2025 the Manali and
Lahaul-Spiti area received about 135 mm water equivalent of snow in 72 hours (ERA5-Land), and hundreds of roads
closed across the state. Clearance crews and machines are limited, and every road takes hours to open.

The intuitive rule, *clear the biggest road first*, often wastes those hours. Reopening a highway section achieves
nothing if another section further along stays blocked, while a short link road can reconnect a whole valley of
villages to a hospital.

## What Snow Triage does
Given the closed roads, the number of crews and an estimate of clearance time per road, Snow Triage proposes an
order and crew assignment for reopening roads, **for a human to review**. Each step says why ("reconnects 4,500
people", or "with R17: together reconnect 3,400 people"), and the plan is shown next to a naive baseline.

Closures can be entered on the map, sent through the API, or extracted from a situation report: Amazon Bedrock
(Nova Lite) reads the report text and returns structured road updates, validated against the known road catalogue.

## How the optimiser works
A village counts as having access when it can reach a hospital **and** a supply centre over open roads. The
optimiser simulates crews over time. Whenever a crew is free it compares:
- single roads, by people newly given access per crew-hour, and
- **lookahead bundles**: for each cut-off village, the cheapest set of closed roads that reconnects it, found with
  a cheapest-path search where open roads cost nothing and closed roads cost their crew-hours. This is what finds
  roads that only help once another road is also cleared.

Every candidate's gain is computed exactly with union-find, the best rate wins, and roads that help nobody are
deferred instead of consuming crew-hours. It is pure Python with no solver, and runs in milliseconds.

## Results
212 closure scenarios on a 22-road Manali to Lahaul-Spiti network. Storm sizes come from the 15 largest real storms
of winters 2023-24 to 2025-26 (ERA5-Land; 12 used directly, 200 resampled with +/-30 % jitter). Closures and
clearance times are simulated from storm size and road altitude. Planning horizon 72 hours.

| 3 crews, mean of 212 scenarios | Report order | Highway first | **Optimised** |
|---|---|---|---|
| Access over time (% of maximum) | 63.3 | 52.8 | **80.9** |
| Mean hours until a cut-off village reaches a hospital | 46.8 | 61.6 | **24.0** |
| Hours to full access | 60.8 | 63.8 | **55.8** |
| Crew-hours used | 153.5 | 132.9 | **125.6** |

With 2 and 5 crews the pattern holds (hospital access in 27.6 vs 53.8-63.0 hours with 2 crews; 18.5 vs
35.1-47.7 with 5). The optimised plan beat both baselines on access-over-time in all 636 runs.

![Comparison](img/comparison.png)

## Built on AWS
API Gateway and three Python 3.12 Lambdas (`/plan`, `/scenarios`, `/parse-bulletin`) defined with AWS SAM; the
optimiser ships as a Lambda layer. DynamoDB stores scenarios and road status, S3 archives raw reports, EventBridge
checks for new reports hourly, Bedrock (Nova Lite) extracts closures from text, Amazon Location Service serves map
tiles, and Amplify hosts the web app.

## Honesty and limitations
- **Simulated**: village populations, closures, clearance times and crew counts. No public source exists for
  crews or clearance times. The results show the method works; they are not a claim about real-world savings.
- **Real**: storm sizes (ERA5-Land reanalysis, which smooths mountain terrain and is not a direct observation),
  road corridor names and approximate geography.
- Crews are assumed to reach any closed road; travel time between jobs is ignored.
- The bulletin fixtures are illustrative texts written by the team, not real SEOC reports.

## What's next
Real SEOC reports through the Bedrock path, Census or WorldPop population, OpenStreetMap networks for whole
districts, crew travel time, and checking the plans with people who run snow clearance.
