# Architecture

_Stub — completed in milestone 8 (with diagram)._

Planned: React/MapLibre (Amplify) → API Gateway → Lambda (thin) → `optimizer/`; DynamoDB (scenarios, closures,
plans); S3 (datasets, raw notices); EventBridge schedule → ingest Lambda → Bedrock (notice → structured closures);
Amazon Location Service for map tiles. The optimiser runs identically locally.
