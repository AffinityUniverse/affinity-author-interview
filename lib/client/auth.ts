import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || "").trim().replace(/\/+$/, "");
export const publishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || "").trim();
function validProjectUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
  } catch { return false; }
}
export const isAuthConfigured = Boolean(validProjectUrl(supabaseUrl) && publishableKey && !publishableKey.startsWith("sb_secret_"));
let client: SupabaseClient | null = null;

/** Created only for administrator authentication; author pages do not require a session. */
export function getSupabase(): SupabaseClient | null {
  if (!isAuthConfigured) return null;
  if (!client) {
    client = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce", storageKey: "affinity-author-interview-auth" },
    });
  }
  return client;
}

export function authErrorMessage(error: { message?: string; code?: string } | null | undefined): string {
  if (!error) return "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.";
  const code = error.code || "";
  const message = error.message || "";
  if (code === "invalid_credentials" || /invalid login credentials/i.test(message)) return "이메일 또는 비밀번호를 확인해주세요.";
  if (code === "email_not_confirmed") return "초대받은 계정의 이메일 인증을 먼저 완료해주세요.";
  if (code === "otp_expired" || /expired|invalid.*token/i.test(message)) return "설정 링크가 만료되었거나 이미 사용되었습니다. 운영 담당자에게 새 링크를 요청해주세요.";
  if (code === "weak_password" || /password.*at least/i.test(message)) return "비밀번호가 계정의 보안 기준에 맞지 않습니다. 더 길고 추측하기 어려운 비밀번호를 사용해주세요.";
  if (code === "same_password") return "이전 비밀번호와 다른 비밀번호를 입력해주세요.";
  if (code.includes("rate_limit") || /rate limit|too many requests/i.test(message)) return "요청이 많아 잠시 기다려야 합니다. 잠시 후 다시 시도해주세요.";
  if (/fetch|network/i.test(message)) return "인터넷 연결을 확인한 후 다시 시도해주세요.";
  return "인증 요청을 처리하지 못했습니다. 입력한 정보 또는 전달받은 링크를 확인해주세요.";
}
