# Azure API capacity check

Run only with explicit authorization on an isolated nonproduction clone. This GET-only test exercises authenticated FastAPI reads through private Azure Container Apps ingress. It does not test web rendering, write flows, external providers, model latency or recovery. Keep the [performance rollout gates](performance-rollout.md) in force.

## Prepare the clone

Seed visible matches for amber, Dior, Terre and rose. Reserve zz-no-match for the empty-result case.

1. Use synthetic data, the intended image and schema, a dedicated test issuer, a database login limited to reads and no production connections. Block external provider access. Seed a representative catalog and 30 distinct synthetic members with existing identity mappings, profiles, 25 owned fragrances and eight wears each. Missing identities trigger application provisioning even on GET and must fail under the read-only role.
2. Use one private runner with k6 1.x, access to the internal ingress and verified TLS. Record the exact runner version, region, image digest, fixture size and replica policy. Verify the target resource and tenant independently. Only internal `scentiq-api-{dev|staging|test}-{eus|eus2|ncus}` ACA origins are accepted. The suffix must match East US, East US 2 or North Central US respectively. For the East US 2 rehearsal, verify the app environment, API, test runner and PostgreSQL all report `eastus2` before measuring latency.
3. Set `SCENTIQ_BENCHMARK_ALLOWED_ORIGIN` in protected runner configuration. Supply `SCENTIQ_BENCHMARK_BASE_URL` separately as the matching HTTPS origin without trailing slash or path. After verification set `SCENTIQ_BENCHMARK_APPROVAL` to `isolated-read-only`.
4. Inject environment variables `SCENTIQ_BENCHMARK_JWT_1` through `_30` and the corresponding `SCENTIQ_BENCHMARK_MEMBER_1` through `_30` (internal UUIDs). Use issuer-approved test JWTs with distinct subjects, email, correct audience and party, and at least 55 minutes remaining. Do not extend production sessions, disable verification or pass secrets through arguments, files or logs. If tokens expire sooner, stop until an approved test issuer can support the run. The runner checks claims for fixture errors. FastAPI verifies signatures.

## Execute

Offline checks, no credentials required:

```sh
node --test scripts/performance/workload.test.mjs
```

On the authorized private runner only, with no k6 environment overrides, cloud outputs or HTTP debug logging:

```sh
k6 run scripts/performance/azure-api.k6.js
```

The single scenario holds five users for five minutes, ramps for two minutes to 15, holds for 30 minutes, ramps for two minutes to 30, holds for 15 minutes and drains for one minute. Do not add browser traffic to these counts. Repeat three times on equivalent fixtures. Store only aggregate results in private storage.

Each user waits 3–11 seconds after one GET. Expected mix is 30% search, 10% popular catalog, 20% collection, 20% lite dashboard, 5% full dashboard and 15% Week page data. Keep recommendation generation, calendar sync and Layering out of this read-only run because they can schedule work or refresh data.

## Interpret results

- Score the two plateaus independently. Require at least 3,000 requests and 100 samples per route per plateau. Insufficient samples do not establish capacity.
- Require p95 ≤250 ms search, ≤300 ms dashboard, <2 seconds for every other route and overall. These are client HTTP durations. Compare server traces and pool waits separately.
- Require ≥99.9% valid responses including payload checks. The script aborts on authentication or observed member mismatch and on cumulative failures above 1% after the first minute. Stop manually for resource exhaustion, unsafe traffic, deployment changes or excessive spend.
- Correlate each plateau with replica count, restarts, CPU, memory, connection waits, database I/O and credit balance. Compare identical runs before and after tuning. Test confirmed cache hits (p95 ≤100 ms), mobile vitals, background interference and freshness separately before release.

## Deployment checks

Pair the new Bicep template with a web image containing `public/health.html`. Confirm a direct HTTP 200 without redirects from that path and `/health/live` on the API. The API checks PostgreSQL only on `/health/ready`. Verify readiness returns 503 during a controlled dependency outage and recovers without a liveness restart. Retain the separate external application test.

Both services retain one warm 0.5 vCPU / 1 GiB replica and a maximum of two. The [HTTP scaler](https://learn.microsoft.com/en-us/azure/container-apps/scale-app) samples over time. Targets of six for the API and ten for the web are trial values, not user limits. Measure scale-out delay, including the first burst. Do not assume either tier reaches two replicas during a 15-user run.

At one API process per replica, allow 8 pooled connections, 2 overflow and 1 dedicated readiness slot per replica. The two-replica ceiling is 22 connections before jobs, administration and overlapping revisions. Confirm usable PostgreSQL slots and headroom before rollout. Pool checkout times out after five seconds. Investigate contention before adding replicas or workers.

Use only aggregate request logs to compare SQL time and query counts. Completed cursor timings include network and execution, exclude pool checkout, pre-ping and ORM processing, and cannot isolate inter-region latency on their own.

```kusto
ContainerAppConsoleLogs_CL
| where TimeGenerated > ago(1h) and ContainerAppName_s startswith "scentiq-api-"
| extend r = parse_json(Log_s)
| where r.event == "http_request_completed" and isnotnull(r.sql_count)
| where r.path in ("/api/v1/fragrances", "/api/v1/page-data/dashboard", "/api/v1/recommendations/week", "/api/v1/page-data/week")
| summarize samples=count(), p95_ms=percentile(todouble(r.duration_ms), 95),
    sql_p95_ms=percentile(todouble(r.sql_ms), 95), statements_p95=percentile(toint(r.sql_count), 95)
    by tostring(r.path), RevisionName_s
```

Stop promotion on stale responses, failed readiness, pool exhaustion or latency regression. Roll back the application images and associated probe template together. Keep the original region and database SKU until the linked rollout gates justify a change.
