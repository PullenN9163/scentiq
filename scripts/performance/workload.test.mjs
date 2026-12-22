import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { action, approvedOrigin, phase, stages, thresholds, validBody, validateUsers } from "./workload.mjs";

test("private nonproduction origin requires explicit approval and exact match", () => {
  const origin = "https://scentiq-api-dev-eus.internal.example.eastus.azurecontainerapps.io";
  const env = { SCENTIQ_BENCHMARK_APPROVAL: "isolated-read-only", SCENTIQ_BENCHMARK_BASE_URL: origin,
    SCENTIQ_BENCHMARK_ALLOWED_ORIGIN: origin };
  assert.equal(approvedOrigin(env), origin);
  assert.throws(() => approvedOrigin({ ...env, SCENTIQ_BENCHMARK_APPROVAL: "" }));
  assert.throws(() => approvedOrigin({ ...env, SCENTIQ_BENCHMARK_ALLOWED_ORIGIN: origin + "/" }));
  for (const target of [origin.replace("-dev-", "-prod-"), origin.replace("https:", "http:"),
    origin.replace(".internal", ""), origin + ".example.org", origin + "/path", origin + "@example.org"]) {
    assert.throws(() => approvedOrigin({ ...env, SCENTIQ_BENCHMARK_BASE_URL: target,
      SCENTIQ_BENCHMARK_ALLOWED_ORIGIN: target }));
  }
});

test("synthetic identity preflight requires 30 distinct members and unexpired credentials", () => {
  const env = {};
  const decode = sub => JSON.stringify({ sub, email: "fixture@example.invalid", exp: 3600 });
  for (let n = 1; n <= 30; n++) {
    env[`SCENTIQ_BENCHMARK_JWT_${n}`] = `fixture.${n}.unused`;
    env[`SCENTIQ_BENCHMARK_MEMBER_${n}`] = String(n);
  }
  validateUsers(env, decode, 0);
  assert.throws(() => validateUsers(env, decode, 500));
  for (const bad of [{ SCENTIQ_BENCHMARK_JWT_30: "fixture.1.unused" },
    { SCENTIQ_BENCHMARK_MEMBER_29: "1" }, { SCENTIQ_BENCHMARK_JWT_1: "" }]) {
    assert.throws(() => validateUsers({ ...env, ...bad }, decode, 0));
  }
});

test("fixed GET mix resolves to current OpenAPI operations", () => {
  const spec = JSON.parse(readFileSync(new URL("../../apps/api/openapi.json", import.meta.url)));
  const counts = {};
  for (let i = 0; i < 100; i++) {
    const [route, path] = action(i);
    const url = new URL("/api/v1" + path, "https://example.invalid");
    const get = spec.paths[url.pathname].get;
    assert.ok(get.responses["200"].content["application/json"]);
    for (const key of url.searchParams.keys()) assert.ok(get.parameters.some(p => p.name === key));
    counts[route] = (counts[route] ?? 0) + 1;
  }
  assert.deepEqual(counts, { search: 30, popular: 10, dashboard: 25, collection: 20, week: 15 });
});

test("thresholds compare each plateau independently and ignore warm-up latency", () => {
  assert.deepEqual(stages.map(s => [s.target, s.duration]), [
    [5, "5m"], [15, "2m"], [15, "30m"], [30, "2m"], [30, "15m"], [0, "1m"],
  ]);
  assert.deepEqual([419, 420, 2219, 2220, 2339, 2340, 3239, 3240].map(phase),
    ["transition", "normal", "normal", "transition", "transition", "stress", "stress", "transition"]);
  const gates = thresholds();
  for (const p of ["normal", "stress"]) {
    assert.deepEqual(gates[`operation_failed{phase:${p}}`], ["rate<=0.001"]);
    assert.deepEqual(gates[`http_req_duration{phase:${p},route:search}`], ["p(95)<=250"]);
    assert.deepEqual(gates[`http_req_duration{phase:${p},route:dashboard}`], ["p(95)<=300"]);
  }
});

test("rejects empty fixtures, malformed JSON shapes and unexpected member responses", () => {
  const match = [{ id: "1", name: "Amber" }];
  assert.ok(validBody("search", match, "one", action(0)[1]));
  assert.ok(!validBody("search", [], "one", action(0)[1]));
  assert.ok(validBody("search", [], "one", action(4)[1]));
  assert.ok(!validBody("search", match, "one", action(4)[1]));
  assert.ok(!validBody("popular", []));
  assert.ok(!validBody("collection", []));
  assert.ok(!validBody("search", {}));
  const body = { me: { id: "one" }, recent_wears: [], insights: {}, owned: [{}] };
  for (const route of ["dashboard", "week"]) {
    assert.ok(validBody(route, body, "one"));
    assert.ok(!validBody(route, body, "two"));
    assert.ok(!validBody(route, undefined, "one"));
  }
});

test("East US 2 accepts only a matching regional private API", () => {
  function verify(origin) {
    return approvedOrigin({ SCENTIQ_BENCHMARK_BASE_URL: origin,
      SCENTIQ_BENCHMARK_ALLOWED_ORIGIN: origin, SCENTIQ_BENCHMARK_APPROVAL: "isolated-read-only" });
  }
  const url = "https://scentiq-api-test-eus2.internal.example.eastus2.azurecontainerapps.io";
  assert.equal(verify(url), url);
  for (const invalid of [url.replace("-eus2", "-eus"), url.replace("eastus2", "eastus"),
    url.replace(".internal", ""), url.replace("-test-", "-prod-")]) {
    assert.throws(() => verify(invalid));
  }
});
