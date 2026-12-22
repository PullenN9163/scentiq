import http from "k6/http";
import encoding from "k6/encoding";
import exec from "k6/execution";
import { sleep } from "k6";
import { Rate } from "k6/metrics";
import { action, approvedOrigin, phase, stages, thresholds, validBody, validateUsers } from "./workload.mjs";

const origin = approvedOrigin(__ENV);
const failed = new Rate("operation_failed");
export const options = {
  scenarios: {
    users: { executor: "ramping-vus", startVUs: 5, stages, gracefulRampDown: "0s" },
  },
  thresholds: thresholds(),
  maxRedirects: 0,
  summaryTrendStats: ["med", "p(75)", "p(95)", "p(99)", "max"],
};

export function setup() {
  validateUsers(__ENV, value => encoding.b64decode(value, "rawurl", "s"), Date.now() / 1000);
}

export default function () {
  const user = exec.vu.idInTest;
  if (user > 30) exec.test.abort("Unexpected VU count.");
  const member = __ENV[`SCENTIQ_BENCHMARK_MEMBER_${user}`];
  const [route, path] = action(Math.floor(Math.random() * 100));
  const tags = { phase: phase((Date.now() - exec.scenario.startTime) / 1000), route, name: route };
  const response = http.get(origin + "/api/v1" + path, {
    headers: { Authorization: "Bearer " + __ENV[`SCENTIQ_BENCHMARK_JWT_${user}`], Accept: "application/json" },
    redirects: 0,
    timeout: "15s",
    tags,
  });
  if ([401, 403].includes(response.status)) exec.test.abort("Authentication failed.");
  let body;
  try {
    body = response.json();
  } catch {
    // A non-JSON response is a failure. Never log the response body.
  }
  if (body?.me?.id && body.me.id !== member) exec.test.abort("Member isolation check failed.");
  failed.add(response.status !== 200 || !validBody(route, body, member, path), tags);
  sleep(3 + Math.random() * 8);
}
