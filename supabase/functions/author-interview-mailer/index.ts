import { createClient } from "@supabase/supabase-js";

const base = Deno.env.get("SUPABASE_URL") ?? "";
let secret = "";
try {
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
  secret = typeof keys.default === "string" ? keys.default : "";
} catch { /* legacy key below */ }
secret ||= Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
if (!base || !secret) throw new Error("Server configuration missing");
const db = createClient(base, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
const origin = "https://affinityuniverse.github.io";
const adminEmail = "affinityuniverse@gmail.com";
const configTable = "af_author_interview_mailer_config";
const outbox = "af_author_interview_email_outbox";
const tokenPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const messagePattern = /^[A-Za-z0-9_-]{1,128}$/;

function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, content-type, apikey", "Vary": "Origin",
    "X-Content-Type-Options": "nosniff"
  } });
}
function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
}
async function digest(s: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), b => b.toString(16).padStart(2, "0")).join("");
}
async function isAdmin(req: Request): Promise<boolean> {
  const jwt = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!jwt) return false;
  const {data, error} = await db.auth.getUser(jwt);
  if (error || !data.user?.email_confirmed_at || data.user.email?.trim().toLowerCase() !== adminEmail) return false;
  const cfg = await db.from("af_author_interview_config").select("allowed_admin_emails").eq("singleton", true).single();
  if (cfg.error || !cfg.data) throw new Error("Configuration lookup failed");
  return Array.isArray(cfg.data.allowed_admin_emails) && cfg.data.allowed_admin_emails.some((v: string) => v.trim().toLowerCase() === adminEmail);
}
async function isWorker(req: Request): Promise<boolean> {
  const key = req.headers.get("x-af-mailer-key") ?? "";
  if (!tokenPattern.test(key)) return false;
  const result = await db.from(configTable).select("singleton").eq("singleton", true).eq("token_hash", await digest(key)).maybeSingle();
  if (result.error) throw new Error("Worker authentication failed");
  return Boolean(result.data);
}
Deno.serve(async (req: Request) => {
  const requestOrigin = req.headers.get("origin");
  if (requestOrigin && requestOrigin !== origin) return reply({error:"ORIGIN_REJECTED"},403);
  if (req.method === "OPTIONS") return new Response(null, {status:204,headers:reply({}).headers});
  if (req.method !== "POST") return reply({error:"METHOD_NOT_ALLOWED"},405);
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "setup" || route === "status") {
      if (!(await isAdmin(req))) return reply({error:"관리자 로그인이 필요합니다."},401);
      if (route === "setup") {
        const token = randomToken();
        const result = await db.from(configTable).upsert({singleton:true,token_hash:await digest(token),created_at:new Date().toISOString(),last_poll_at:null,last_sent_at:null},{onConflict:"singleton"});
        if (result.error) throw new Error("Worker setup failed");
        return reply({token,endpoint:base.replace(/\/+$/,"")+"/functions/v1/author-interview-mailer"});
      }
      const [cfg,pending,sent] = await Promise.all([
        db.from(configTable).select("created_at,last_poll_at,last_sent_at").eq("singleton",true).maybeSingle(),
        db.from(outbox).select("event_id",{count:"exact",head:true}).is("sent_at",null),
        db.from(outbox).select("event_id",{count:"exact",head:true}).not("sent_at","is",null)
      ]);
      if (cfg.error || pending.error || sent.error) throw new Error("Status query failed");
      return reply({configured:!!cfg.data,lastPollAt:cfg.data?.last_poll_at??null,lastSentAt:cfg.data?.last_sent_at??null,pending:pending.count??0,sent:sent.count??0,
        healthy:!!cfg.data?.last_poll_at && Date.now()-new Date(cfg.data.last_poll_at).getTime()<15*60*1000});
    }
    if (!["check","poll","ack"].includes(route ?? "")) return reply({error:"NOT_FOUND"},404);
    if (!(await isWorker(req))) return reply({error:"WORKER_UNAUTHORIZED"},401);
    if (route === "check") return reply({ok:true});
    if (route === "poll") {
      const claim = crypto.randomUUID();
      const {data,error} = await db.rpc("af_author_interview_mail_claim",{p_claim:claim,p_limit:10,p_source:"script"});
      if (error || !Array.isArray(data)) throw new Error("Queue claim failed");
      return reply({claim,events:data});
    }
    const body = await req.json().catch(() => null);
    if (!body || typeof body.claim!=="string" || !uuidPattern.test(body.claim) || typeof body.event!=="string" || !uuidPattern.test(body.event) || typeof body.messageId!=="string" || !messagePattern.test(body.messageId)) return reply({error:"INVALID_ACK"},400);
    const {data,error} = await db.rpc("af_author_interview_mail_ack",{p_claim:body.claim,p_event:body.event,p_message:body.messageId,p_source:"script"});
    if (error) throw new Error("Queue acknowledgement failed");
    return data===true?reply({ok:true}):reply({error:"CLAIM_EXPIRED"},409);
  } catch {
    // Never log submitted names, mail contents, credentials or user tokens.
    console.error("Author interview mailer request failed",route??"unknown");
    return reply({error:"메일 연결 요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요."},503);
  }
});
