import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

// Execute the real TypeScript client with only its build-time configuration and
// authentication provider replaced. Every network request is intercepted.
const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
const source = await readFile(new URL("../lib/client/api.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(
  source.replace('import { getSupabase, supabaseUrl } from "./auth";',
    'const supabaseUrl = "https://interview-test.supabase.co"; function getSupabase() { return globalThis.__interviewClientTestAuth; }')
    .replaceAll("import.meta.env.VITE_INTERVIEW_API_URL", "undefined"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const { apiRequest, apiUrl, ApiError } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
let captured = [];
let sessionCalls = 0;
let activeSession = { access_token: "unit-test-administrator-token" };

beforeEach(() => {
  captured = []; sessionCalls = 0;
  activeSession = { access_token: "unit-test-administrator-token" };
  globalThis.__interviewClientTestAuth = { auth: { async getSession() { sessionCalls++; return { data: { session: activeSession }, error: null }; } } };
  globalThis.fetch = async (url, options) => {
    captured.push({ url, options });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
});

after(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow;
  delete globalThis.__interviewClientTestAuth;
});

test("writer saves never receive an administrator JWT", async () => {
  await apiRequest("/api/i/dedicated-writer-token/save", {
    method: "POST", headers: { Authorization: "Bearer accidental-caller-token" },
    body: JSON.stringify({ answers: { q1: "A writer answer" }, revision: 2 }),
  });
  assert.equal(sessionCalls, 0);
  assert.equal(captured[0].url, "https://interview-test.supabase.co/functions/v1/author-interview/api/i/dedicated-writer-token/save");
  assert.equal(captured[0].options.headers.has("Authorization"), false);
  assert.equal(captured[0].options.credentials, "omit");
  assert.equal(captured[0].options.headers.get("Content-Type"), "application/json");
});

test("photo uploads keep FormData and allow the browser to set its multipart boundary", async () => {
  const form = new FormData();
  form.append("file", new File([new Uint8Array([1, 2, 3])], "portrait.png", { type: "image/png" }));
  await apiRequest("/api/i/dedicated-writer-token/photos", { method: "POST", body: form });
  assert.equal(captured[0].options.body, form);
  assert.equal(captured[0].options.headers.has("Content-Type"), false);
  assert.equal(captured[0].options.headers.has("Authorization"), false);
  assert.equal(sessionCalls, 0);
});

test("administrator queries carry the current Supabase access token", async () => {
  await apiRequest("/api/interviews?includeArchived=1");
  assert.equal(sessionCalls, 1);
  assert.equal(captured[0].options.headers.get("Authorization"), "Bearer unit-test-administrator-token");
  assert.equal(captured[0].options.cache, "no-store");
});

test("an unauthenticated browser cannot make an administrator write", async () => {
  activeSession = null;
  await assert.rejects(apiRequest("/api/interviews", { method: "POST", body: "{}" }),
    (error) => error instanceof ApiError && error.status === 401 && error.code === "AUTH_REQUIRED");
  assert.equal(captured.length, 0);
});

test("session discovery supports an anonymous browser without inventing an identity", async () => {
  activeSession = null;
  globalThis.fetch = async (url, options) => {
    captured.push({ url, options });
    return new Response(JSON.stringify({ authenticated: false }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const session = await apiRequest("/api/session");
  assert.equal(session.authenticated, false);
  assert.equal(captured[0].options.headers.has("Authorization"), false);
});

test("save conflicts preserve the status and error code used by the comparison dialog", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: "A newer answer exists.", code: "SAVE_CONFLICT" }), { status: 409, headers: { "Content-Type": "application/json" } });
  await assert.rejects(apiRequest("/api/i/dedicated-writer-token/save", { method: "POST", body: "{}" }),
    (error) => error instanceof ApiError && error.status === 409 && error.code === "SAVE_CONFLICT");
});

test("an uncertain network result remains distinguishable from a rejected save", async () => {
  globalThis.fetch = async () => { throw new TypeError("network unavailable"); };
  await assert.rejects(apiRequest("/api/i/dedicated-writer-token/photos", { method: "POST", body: new FormData() }),
    (error) => error instanceof ApiError && error.status === 0 && error.code === "NETWORK_ERROR");
});

test("one-time setup uses its dedicated credential instead of an administrator session", async () => {
  await apiRequest("/api/setup", { method: "POST", body: JSON.stringify({ setupToken: "unit-test-bootstrap", email: "test@example.invalid", mode: "invite" }) });
  assert.equal(sessionCalls, 0);
  assert.equal(captured[0].options.headers.has("Authorization"), false);
});

test("API helpers reject non-API paths", () => {
  assert.throws(() => apiUrl("https://unrelated.example.invalid/collect"), (error) => error instanceof ApiError && error.status === 400);
});

test("GitHub Pages links retain the repository base and use hash routes", async () => {
  globalThis.window = { location: { origin: "https://affinityuniverse.github.io" } };
  const navigationSource = await readFile(new URL("../lib/client/navigation.ts", import.meta.url), "utf8");
  const navigationCompiled = ts.transpileModule(navigationSource.replaceAll("import.meta.env.BASE_URL", '"/affinity-author-interview/"'),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const navigation = await import(`data:text/javascript;base64,${Buffer.from(navigationCompiled).toString("base64")}`);
  assert.equal(navigation.appUrl("/i/writer-token"), "https://affinityuniverse.github.io/affinity-author-interview/#/i/writer-token");
  assert.equal(navigation.assetUrl("/assets/affinity-official-lockup.png"), "/affinity-author-interview/assets/affinity-official-lockup.png");
  assert.equal(navigation.authRedirectUrl(), "https://affinityuniverse.github.io/affinity-author-interview/?auth=recovery");
});
