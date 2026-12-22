// Shared by k6 and the offline contract tests.
const privateApi = /^https:\/\/scentiq-api-(dev|staging|test)-(eus|eus2|ncus)\.internal\.[a-z0-9-]+\.(eastus|eastus2|northcentralus)\.azurecontainerapps\.io$/;

export function approvedOrigin(env) {
  const origin = env.SCENTIQ_BENCHMARK_BASE_URL;
  const match = privateApi.exec(origin);
  const regions = { eus: "eastus", eus2: "eastus2", ncus: "northcentralus" };
  if (env.SCENTIQ_BENCHMARK_APPROVAL !== "isolated-read-only" ||
      !match || regions[match[2]] !== match[3] || origin !== env.SCENTIQ_BENCHMARK_ALLOWED_ORIGIN) {
    throw new Error("An approved private nonproduction API origin and isolated read-only fixtures are required.");
  }
  return origin;
}

export function validateUsers(env, decode, nowSeconds) {
  const subjects = new Set();
  const members = new Set();
  for (let i = 1; i <= 30; i++) {
    const token = env[`SCENTIQ_BENCHMARK_JWT_${i}`];
    const member = env[`SCENTIQ_BENCHMARK_MEMBER_${i}`];
    try {
      if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw new Error();
      const claims = JSON.parse(decode(token.split(".")[1]));
      if (!member || members.has(member) || !claims.sub || subjects.has(claims.sub) ||
          !claims.email || !Number.isFinite(claims.exp) || claims.exp < nowSeconds + 55 * 60) {
        throw new Error();
      }
      subjects.add(claims.sub);
      members.add(member);
    } catch {
      // Never display a parsing error, token, or subject in the k6 log.
      throw new Error(`Invalid, duplicate, or short-lived synthetic identity at slot ${i}.`);
    }
  }
}

export const stages = [
  { duration: "5m", target: 5 },
  { duration: "2m", target: 15 },
  { duration: "30m", target: 15 },
  { duration: "2m", target: 30 },
  { duration: "15m", target: 30 },
  { duration: "1m", target: 0 },
];

export function phase(seconds) {
  if (seconds >= 420 && seconds < 2220) return "normal";
  if (seconds >= 2340 && seconds < 3240) return "stress";
  return "transition";
}

const terms = ["amber", "Dior", "Terre", "rose", "zz-no-match"];
export function action(slot) {
  if (slot < 30) return ["search", "/fragrances?q=" + terms[slot % terms.length] + "&limit=25"];
  if (slot < 40) return ["popular", "/fragrances?sort=popular&limit=25"];
  if (slot < 60) return ["collection", "/collection"];
  if (slot < 80) return ["dashboard", "/page-data/dashboard?lite=true"];
  if (slot < 85) return ["dashboard", "/page-data/dashboard"];
  return ["week", "/page-data/week"];
}

export function validBody(route, body, member, path) {
  if (route === "search" || route === "popular") {
    const expectMiss = route === "search" && path === "/fragrances?q=zz-no-match&limit=25";
    return Array.isArray(body) && (expectMiss ? body.length === 0 : body.length > 0) &&
      body.every(item => item?.id && item.name);
  }
  if (route === "collection") return Array.isArray(body) && body.length > 0 &&
    body.every(item => item?.fragrance?.id);
  if (body?.me?.id !== member) return false;
  if (route === "dashboard") return !!body.insights && Array.isArray(body.recent_wears);
  return route === "week" && Array.isArray(body.owned) && body.owned.length > 0;
}

export function thresholds() {
  const gates = {
    operation_failed: [{ threshold: "rate<=0.01", abortOnFail: true, delayAbortEval: "60s" }],
  };
  for (const p of ["normal", "stress"]) {
    gates[`operation_failed{phase:${p}}`] = ["rate<=0.001"];
    gates[`http_reqs{phase:${p}}`] = ["count>=3000"];
    gates[`http_req_duration{phase:${p}}`] = ["p(95)<2000"];
    for (const route of ["search", "popular", "dashboard", "collection", "week"]) {
      const selector = `{phase:${p},route:${route}}`;
      gates["http_reqs" + selector] = ["count>=100"];
      gates["http_req_duration" + selector] =
        [route === "search" ? "p(95)<=250" : route === "dashboard" ? "p(95)<=300" : "p(95)<2000"];
    }
  }
  return gates;
}
