import { createClient } from "@supabase/supabase-js";
import { createHandler } from "./handler.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "";
let secret = "";
try {
  const modernKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
  secret = typeof modernKeys.default === "string" ? modernKeys.default : "";
} catch { /* Legacy service-role environments are supported below. */ }
secret ||= Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
if (!url || !secret) throw new Error("Server-owned Supabase configuration is missing");

const client = createClient(url, secret, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

// Author links authorize requests using a 256-bit random token. Admin requests
// authenticate their user JWT inside the handler. No service key reaches clients.
Deno.serve(createHandler(client, `${url}/functions/v1/author-interview`));
