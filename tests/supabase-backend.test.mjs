import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
const root = resolve(import.meta.dirname, "..");
const sourceRoot = join(root, "supabase/functions/author-interview");
const compiled = await mkdtemp(join(tmpdir(), "interview-postgres-test-"));
await writeFile(join(compiled, "package.json"), '{"type":"commonjs"}');
for (const file of ["types", "templates", "errors", "validation", "http", "service", "handler"]) {
  const source = await readFile(join(sourceRoot, `${file}.ts`), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    .replace(/require\("(\.\/.+)\.ts"\)/g, 'require("$1.js")');
  await mkdir(dirname(join(compiled, file)), { recursive: true });
  await writeFile(join(compiled, `${file}.js`), output);
}
const require = createRequire(import.meta.url);
const { createHandler } = require(join(compiled, "handler.js"));
const { InterviewService, sha256, makeToken, PHOTO_BUCKET } = require(join(compiled, "service.js"));
const { getQuestions, PHOTO_NOTE, MAX_PHOTO_BYTES } = require(join(compiled, "templates.js"));
const { ApiError } = require(join(compiled, "errors.js"));
after(() => rm(compiled, { recursive: true, force: true }));

const API_BASE = "https://project.supabase.test/functions/v1/author-interview";
const ORIGIN = "https://affinityuniverse.github.io";
const APP_URL = `${ORIGIN}/affinity-author-interview/`;
const OWNER_A = "10000000-0000-4000-8000-000000000001";
const OWNER_B = "10000000-0000-4000-8000-000000000002";
const emailA = "admin-a@example.test";
const emailB = "admin-b@example.test";

class MemoryStorage {
  objects = new Map();
  bucketExists = true;
  public = false;
  onUpload = null;
  async getBucket() {
    return this.bucketExists ? { data: { public: this.public }, error: null } : { data: null, error: { statusCode: "404" } };
  }
  async createBucket(name, options) {
    assert.equal(name, PHOTO_BUCKET); assert.equal(options.public, false);
    assert.equal(options.fileSizeLimit, MAX_PHOTO_BYTES);
    this.bucketExists = true; this.public = false;
    return { data: { name }, error: null };
  }
  from(bucket) {
    assert.equal(bucket, PHOTO_BUCKET);
    return {
      upload: async (key, bytes, options) => {
        assert.equal(options.upsert, false);
        if (!this.bucketExists) return { error: { statusCode: "404" } };
        this.objects.set(key, { bytes: Uint8Array.from(bytes), options });
        if (this.onUpload) await this.onUpload(key);
        return { data: { path: key }, error: null };
      },
      remove: async (keys) => { for (const key of keys) this.objects.delete(key); return { data: [], error: null }; },
      download: async (key) => {
        const item = this.objects.get(key);
        return item ? { data: new Blob([item.bytes]), error: null } : { data: null, error: { statusCode: "404" } };
      },
      createSignedUrl: async (key, seconds) => {
        assert.equal(seconds, 300);
        return { data: { signedUrl: `https://storage.example.test/private/${encodeURIComponent(key)}?token=short-lived-test` }, error: null };
      },
    };
  }
}

function quote(identifier) { assert.match(identifier, /^[a-z_]+$/); return `"${identifier}"`; }
function pgError(error) { return { code: error.code, message: error.message, details: error.detail }; }

class PostgresClient {
  constructor(db) {
    this.db = db;
    this.storage = new MemoryStorage();
    this.authUsers = new Map([
      ["admin-a", { id: OWNER_A, email: emailA, email_confirmed_at: "2026-01-01T00:00:00Z" }],
      ["admin-b", { id: OWNER_B, email: emailB, email_confirmed_at: "2026-01-01T00:00:00Z" }],
      ["unlisted", { id: OWNER_B, email: "stranger@example.test", email_confirmed_at: "2026-01-01T00:00:00Z" }],
      ["unverified", { id: OWNER_A, email: emailA, email_confirmed_at: null }],
    ]);
    this.generatedLinks = [];
    this.auth = {
      getUser: async (token) => {
        const user = this.authUsers.get(token);
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "invalid JWT" } };
      },
      admin: { generateLink: async (params) => {
        this.generatedLinks.push(params);
        return { data: { properties: { hashed_token: makeToken() } }, error: null };
      } },
    };
  }
  async rpc(name, args) {
    assert.match(name, /^af_author_interview_[a-z_]+$/);
    const entries = Object.entries(args);
    const sql = `select public.${quote(name)}(${entries.map(([key], index) => `${quote(key)} => $${index + 1}`).join(",")}) as result`;
    try {
      const values = entries.map(([, value]) => value && typeof value === "object" ? JSON.stringify(value) : value);
      const result = await this.db.query(sql, values);
      return { data: result.rows[0].result, error: null };
    } catch (error) { return { data: null, error: pgError(error) }; }
  }
  from(table) {
    assert.match(table, /^af_author_interview/);
    const filters = [];
    let columns = "*";
    const run = async (maybe) => {
      try {
        const sql = `SELECT ${columns.split(",").map(quote).join(",")} FROM public.${quote(table)} WHERE ${filters.map(([column], index) => `${quote(column)} = $${index + 1}`).join(" AND ")}`;
        const result = await this.db.query(sql, filters.map(([, value]) => value));
        if (!maybe && result.rows.length !== 1) return { data: null, error: { code: "PGRST116" } };
        return { data: result.rows[0] ?? null, error: null };
      } catch (error) { return { data: null, error: pgError(error) }; }
    };
    const builder = {
      select: (value) => { columns = value; return builder; },
      eq: (column, value) => { filters.push([column, value]); return builder; },
      single: () => run(false),
      maybeSingle: () => run(true),
    };
    return builder;
  }
}

let sharedMigration;
async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; GRANT USAGE ON SCHEMA public TO service_role, anon, authenticated;");
  sharedMigration ??= await readFile(join(root, "supabase/migrations/20261214055509_author_interview_backend.sql"), "utf8");
  await db.exec(sharedMigration);
  await db.query("INSERT INTO public.af_author_interview_config(singleton,allowed_admin_emails,allowed_origins,app_url) VALUES(true,$1::text[],$2::text[],$3)", [[emailA, emailB], [ORIGIN], APP_URL]);
  await db.exec("SET ROLE service_role");
  const client = new PostgresClient(db);
  const service = new InterviewService(client, API_BASE);
  const handler = createHandler(client, API_BASE);
  const call = async (path, options = {}) => {
    const headers = new Headers({ origin: ORIGIN, ...options.headers });
    if (options.auth) headers.set("authorization", `Bearer ${options.auth}`);
    let body;
    if (options.body instanceof FormData) body = options.body;
    else if (options.body !== undefined) { body = JSON.stringify(options.body); headers.set("content-type", "application/json"); }
    const response = await handler(new Request(`${API_BASE}${path}`, { method: options.method ?? "GET", headers, body }));
    const data = response.headers.get("content-type")?.startsWith("application/json") ? await response.json() : null;
    return { response, data };
  };
  const create = async (type = "child", auth = "admin-a") => {
    const result = await call("/api/interviews", { method: "POST", auth, body: { authorName: "김작가", bookTitle: "별 $& 이야기", type } });
    assert.equal(result.response.status, 201, JSON.stringify(result.data));
    return result.data.interview;
  };
  return { db, client, service, handler, call, create };
}

const tinyPng = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=", "base64"));
function photo(name = "작가 사진.png") { return new File([tinyPng], name, { type: "image/png" }); }
function complete(interview, suffix = "") { return Object.fromEntries(interview.questions.map((question) => [question.id, `답변 ${question.id}${suffix}`])); }
function hasCode(code, status) { return (error) => error instanceof ApiError && error.code === code && (!status || error.status === status); }

test("migration protects all namespaced tables and RPCs from anon/authenticated", async (t) => {
  const { db } = await fixture(t);
  const rows = await db.query("SELECT relname, relrowsecurity FROM pg_class JOIN pg_namespace ON pg_namespace.oid=pg_class.relnamespace WHERE nspname='public' AND relkind='r' AND relname LIKE 'af_author_interview%'");
  assert.equal(rows.rows.length, 4);
  assert.ok(rows.rows.every((row) => row.relrowsecurity));
  const funcs = await db.query("SELECT p.oid::regprocedure AS name, p.prosecdef, has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute, has_function_privilege('authenticated',p.oid,'EXECUTE') AS user_execute FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'af_author_interview_%'");
  assert.ok(funcs.rows.length >= 10);
  assert.ok(funcs.rows.every((row) => !row.prosecdef && !row.anon_execute && !row.user_execute));
  await db.exec("SET ROLE anon");
  await assert.rejects(db.query("SELECT * FROM public.af_author_interviews"), (error) => error.code === "42501");
  await assert.rejects(db.query("SELECT public.af_author_interview_read($1)", ["a".repeat(64)]), (error) => error.code === "42501");
  await db.exec("SET ROLE service_role");
});

test("JWT validation, confirmed allowlisted email, owner isolation, exact 8/9 questions and CORS", async (t) => {
  const { call, create } = await fixture(t);
  assert.deepEqual((await call("/api/session")).data, { authenticated: false });
  assert.deepEqual((await call("/api/session", { auth: "unlisted" })).data, { authenticated: false, accessDenied: true });
  assert.deepEqual((await call("/api/session", { auth: "unverified" })).data, { authenticated: false, accessDenied: true });
  assert.equal((await call("/api/interviews")).response.status, 401);
  assert.equal((await call("/api/interviews", { auth: "forged-jwt" })).response.status, 401);
  assert.equal((await call("/api/interviews", { auth: "unlisted" })).response.status, 403);
  const child = await create();
  const adult = await create("adult", "admin-b");
  assert.equal(child.questions.length, 8); assert.equal(adult.questions.length, 9);
  assert.equal(child.questions[2].text, "이번에 출간한 《별 $& 이야기》 그림책은 어떤 스토리인가요?");
  assert.match(child.token, /^[a-f0-9]{64}$/); assert.notEqual(child.token, adult.token);
  assert.equal((await call("/api/interviews", { auth: "admin-a" })).data.interviews.length, 1);
  assert.equal((await call(`/api/interviews/${child.id}`, { auth: "admin-b" })).response.status, 404);
  const rejected = await call("/api/session", { headers: { origin: "https://evil.example" } });
  assert.equal(rejected.response.status, 403); assert.equal(rejected.response.headers.has("access-control-allow-origin"), false);
  const preflight = await call("/api/session", { method: "OPTIONS" });
  assert.equal(preflight.response.status, 204); assert.equal(preflight.response.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(PHOTO_NOTE, "※ 작가 사진은 증명사진이나 프로필 사진 외에도 옆모습이 담긴 사진 등 자연스러운 일상 사진도 가능합니다.");
});

test("Postgres saves preserve text, retain question snapshot and reject stale/unknown answers", async (t) => {
  const { create, service, db, call } = await fixture(t);
  const interview = await create();
  const answers = { ...interview.answers, q1: "  문장 앞 공백\n\n" };
  const saved = await service.save(interview.token, { answers, revision: 0 });
  assert.equal(saved.answers.q1, answers.q1); assert.equal(saved.revision, 1);
  await assert.rejects(service.save(interview.token, { answers, revision: 0 }), hasCode("SAVE_CONFLICT", 409));
  await assert.rejects(service.save(interview.token, { answers: { ...answers, q9: "잘못된 질문" }, revision: 1 }), hasCode("UNKNOWN_QUESTION", 422));
  const updates = await Promise.allSettled([
    service.save(interview.token, { answers: { ...answers, q2: "화면A" }, revision: 1 }),
    service.save(interview.token, { answers: { ...answers, q2: "화면B" }, revision: 1 }),
  ]);
  assert.equal(updates.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(updates.find((r) => r.status === "rejected").reason.code, "SAVE_CONFLICT");
  const snapshot = await db.query("SELECT questions FROM public.af_author_interviews WHERE id=$1", [interview.id]);
  assert.equal(snapshot.rows[0].questions.length, 8);
  assert.equal(snapshot.rows[0].questions[2].text, "이번에 출간한 《저서명》 그림책은 어떤 스토리인가요?");
  const updated = await call(`/api/interviews/${interview.id}`, { method: "PATCH", auth: "admin-a", body: { bookTitle: "새 제목 $' 그대로" } });
  assert.equal(updated.response.status, 200);
  assert.equal(updated.data.interview.questions[2].text, "이번에 출간한 《새 제목 $' 그대로》 그림책은 어떤 스토리인가요?");
  assert.equal(updated.data.interview.answers.q1, answers.q1);
});

test("all answers and photo are required; submission locks answers/photos until owner reopen", async (t) => {
  const { create, service, call } = await fixture(t);
  let interview = await create("adult");
  await assert.rejects(service.save(interview.token, { answers: interview.answers, revision: 0 }, true), hasCode("ANSWER_REQUIRED", 422));
  await assert.rejects(service.save(interview.token, { answers: complete(interview), revision: 0 }, true), hasCode("PHOTOS_REQUIRED", 422));
  interview = await service.addPhoto(interview.token, photo());
  const submitted = await service.save(interview.token, { answers: complete(interview), revision: interview.revision }, true);
  assert.equal(submitted.status, "submitted"); assert.ok(submitted.submittedAt);
  await assert.rejects(service.save(submitted.token, { answers: submitted.answers, revision: submitted.revision }), hasCode("INTERVIEW_SUBMITTED", 409));
  await assert.rejects(service.addPhoto(submitted.token, photo()), hasCode("INTERVIEW_SUBMITTED", 409));
  await assert.rejects(service.removePhoto(submitted.token, submitted.photos[0].id), hasCode("INTERVIEW_SUBMITTED", 409));
  const reopened = await call(`/api/interviews/${submitted.id}`, { method: "PATCH", auth: "admin-a", body: { action: "reopen" } });
  assert.equal(reopened.data.interview.status, "draft");
  assert.deepEqual(reopened.data.interview.answers, submitted.answers);
  assert.equal(reopened.data.interview.photos.length, 1);
});

test("concurrent photo uploads keep only two and clean up rejected private objects", async (t) => {
  const { create, service, client } = await fixture(t);
  const interview = await create();
  const results = await Promise.allSettled([service.addPhoto(interview.token, photo("one.png")), service.addPhoto(interview.token, photo("two.png")), service.addPhoto(interview.token, photo("three.png"))]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "PHOTO_LIMIT");
  assert.equal(client.storage.objects.size, 2);
  const result = await service.read(interview.token);
  assert.equal(result.photos.length, 2); assert.equal(result.revision, 2);
  assert.ok(result.photos.every((p) => p.url.startsWith(`${API_BASE}/api/i/${interview.token}/photos/`) && !("storageKey" in p)));
});

test("upload/submission and delete/submission races cannot mutate a locked final record", async (t) => {
  const { create, service, client } = await fixture(t);
  let interview = await create();
  interview = await service.addPhoto(interview.token, photo());
  let release; let entered;
  const gate = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { entered = resolve; });
  client.storage.onUpload = async () => { entered(); await gate; };
  const pending = service.addPhoto(interview.token, photo("late.png"));
  await started;
  const submitted = await service.save(interview.token, { answers: complete(interview), revision: interview.revision }, true);
  release();
  await assert.rejects(pending, hasCode("INTERVIEW_SUBMITTED", 409));
  assert.equal(client.storage.objects.size, 1);
  assert.equal((await service.read(interview.token)).revision, submitted.revision);
  client.storage.onUpload = null;
  let other = await create();
  other = await service.addPhoto(other.token, photo());
  const race = await Promise.allSettled([service.removePhoto(other.token, other.photos[0].id), service.save(other.token, { answers: complete(other), revision: other.revision }, true)]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  const final = await service.read(other.token);
  assert.ok(final.status !== "submitted" || final.photos.length >= 1);
});

test("photo bytes and archive access stay private while owner gets a short lived archive URL", async (t) => {
  const { create, service, call } = await fixture(t);
  let first = await create(); const second = await create();
  first = await service.addPhoto(first.token, photo("../../사진\r\n.html"));
  const id = first.photos[0].id;
  assert.equal(first.photos[0].name, "사진.png");
  await assert.rejects(service.photo(second.token, id, false), hasCode("NOT_FOUND", 404));
  const bytes = await service.photo(first.token, id, true);
  assert.equal(bytes.headers.get("x-content-type-options"), "nosniff");
  assert.match(bytes.headers.get("content-disposition"), /^attachment/);
  assert.deepEqual(new Uint8Array(await bytes.arrayBuffer()), tinyPng);
  const archived = await call(`/api/interviews/${first.id}`, { method: "PATCH", auth: "admin-a", body: { action: "archive" } });
  assert.equal(archived.data.interview.archived, true);
  assert.match(archived.data.interview.photos[0].url, /^https:\/\/storage\.example\.test\/private\//);
  await assert.rejects(service.read(first.token), hasCode("INTERVIEW_ARCHIVED", 410));
  await assert.rejects(service.photo(first.token, id, false), hasCode("INTERVIEW_ARCHIVED", 410));
  assert.equal((await call(`/api/interviews/${first.id}`, { auth: "admin-b" })).response.status, 404);
  assert.equal((await call("/api/interviews", { auth: "admin-a" })).data.interviews.length, 1);
  assert.equal((await call("/api/interviews?includeArchived=1", { auth: "admin-a" })).data.interviews.length, 2);
});

test("setup hash is single use, email-bound and expiry-bound; no email or password mutation", async (t) => {
  const { db, service, client } = await fixture(t);
  const token = makeToken();
  await db.query("INSERT INTO public.af_author_interview_setup_tokens(token_hash,email,expires_at) VALUES($1,$2,now()+interval '30 minutes')", [await sha256(token), emailA]);
  client.storage.bucketExists = false;
  await assert.rejects(service.setup({ email: emailB, setupToken: token, mode: "invite" }), hasCode("SETUP_REJECTED", 403));
  const results = await Promise.allSettled([
    service.setup({ email: emailA, setupToken: token, mode: "magiclink" }),
    service.setup({ email: emailA, setupToken: token, mode: "magiclink" }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "SETUP_REJECTED");
  assert.equal(client.generatedLinks.length, 1);
  assert.deepEqual(client.generatedLinks[0], { type: "magiclink", email: emailA });
  const setup = results.find((r) => r.status === "fulfilled").value;
  assert.ok(setup.setupUrl.startsWith(`${APP_URL}#/auth?token_hash=`));
  assert.ok(setup.setupUrl.endsWith("&type=magiclink"));
  assert.ok(!setup.setupUrl.includes(token));
  assert.equal(client.storage.public, false);
  const expired = makeToken();
  await db.query("INSERT INTO public.af_author_interview_setup_tokens(token_hash,email,expires_at) VALUES($1,$2,now()-interval '1 minute')", [await sha256(expired), emailA]);
  await assert.rejects(service.setup({ email: emailA, setupToken: expired, mode: "invite" }), hasCode("SETUP_REJECTED", 403));
});

test("spoofed and oversized images are rejected without adding Storage objects", async (t) => {
  const { create, service, client, call } = await fixture(t);
  const interview = await create();
  await assert.rejects(service.addPhoto(interview.token, new File(["<svg/>"], "fake.png", { type: "image/png" })), hasCode("INVALID_PHOTO_TYPE", 415));
  await assert.rejects(service.addPhoto(interview.token, new File([tinyPng], "wrong.jpg", { type: "image/jpeg" })), hasCode("PHOTO_TYPE_MISMATCH", 415));
  await assert.rejects(service.addPhoto(interview.token, new File([new Uint8Array(MAX_PHOTO_BYTES + 1)], "large.png", { type: "image/png" })), hasCode("PHOTO_TOO_LARGE", 413));
  assert.equal(client.storage.objects.size, 0);
  const form = new FormData(); form.set("file", photo());
  const uploaded = await call(`/api/i/${interview.token}/photos`, { method: "POST", body: form });
  assert.equal(uploaded.response.status, 201, JSON.stringify(uploaded.data));
  assert.equal(uploaded.data.interview.photos.length, 1);
});
