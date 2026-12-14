import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, KeyRound, LoaderCircle, LockKeyhole, LogOut, Mail, ShieldCheck } from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import { BrandHeader, PageFooter } from "./brand";
import { authErrorMessage, getSupabase, isAuthConfigured } from "@/lib/client/auth";
import { appUrl, authRedirectUrl, navigate } from "@/lib/client/navigation";
import "@/app/auth.css";

const authRecoveryEnabled = import.meta.env.VITE_AUTH_RECOVERY_ENABLED === "true";

export function LoginPanel({ accessDenied = false, error: pageError = "" }: { accessDenied?: boolean; error?: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"login" | "reset">("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (mode === "reset" && !authRecoveryEnabled) {
      setMode("login");
      setError("비밀번호 재설정은 운영 담당자에게 문의해주세요.");
      return;
    }
    const client = getSupabase();
    if (!client) { setError("관리자 로그인 연결 설정이 필요합니다. 운영 담당자에게 문의해주세요."); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      if (mode === "reset") {
        const result = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo: authRedirectUrl() });
        if (result.error) setError(authErrorMessage(result.error));
        else setMessage("등록된 계정이 있다면 비밀번호 재설정 안내가 발송됩니다. 이메일을 확인해주세요.");
      } else {
        const result = await client.auth.signInWithPassword({ email: email.trim(), password });
        if (result.error) setError(authErrorMessage(result.error));
        else setPassword("");
      }
    } catch { setError("로그인 서버에 연결하지 못했습니다. 인터넷 연결을 확인해주세요."); }
    finally { setBusy(false); }
  }
  async function switchAccount() {
    setBusy(true); setError("");
    const result = await getSupabase()?.auth.signOut({ scope: "local" });
    if (result?.error) setError(authErrorMessage(result.error));
    setBusy(false);
  }
  return <div className="login-state auth-login">
    <div className="login-icon">{mode === "reset" ? <Mail size={32} /> : <LockKeyhole size={34} />}</div>
    <h2>{accessDenied ? "이 계정에는 관리자 권한이 없습니다." : mode === "reset" ? "비밀번호 재설정" : "관리자 로그인"}</h2>
    <p>{accessDenied ? <>등록된 관리자 계정으로<br />다시 로그인해주세요.</> : mode === "reset" ? <>관리자로 등록된 이메일을 입력해주세요.<br />비밀번호 재설정 안내를 보내드립니다.</> : <>등록된 관리자 계정으로 로그인하면<br />인터뷰 답변과 사진을 확인할 수 있습니다.</>}</p>
    {(error || pageError) && <div className="error-box" role="alert"><AlertCircle size={18} />{error || pageError}</div>}
    {message && <div className="info-box" role="status">{message}</div>}
    {accessDenied ? <button className="btn btn-primary" type="button" disabled={busy} onClick={() => { void switchAccount(); }}><LogOut size={18} />계정 변경</button>
      : <form className="auth-form" onSubmit={(event) => { void submit(event); }}>
        <div className="field"><label htmlFor="admin-email">이메일</label><input id="admin-email" className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" placeholder="관리자 이메일을 입력해주세요" required disabled={busy || !isAuthConfigured} /></div>
        {mode === "login" && <div className="field"><label htmlFor="admin-password">비밀번호</label><input id="admin-password" className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" placeholder="비밀번호를 입력해주세요" required disabled={busy || !isAuthConfigured} /></div>}
        <button type="submit" className="btn btn-primary btn-wide" disabled={busy || !isAuthConfigured}>{busy ? <LoaderCircle size={18} className="spin" /> : mode === "reset" ? <Mail size={18} /> : <ShieldCheck size={18} />}{mode === "reset" ? "재설정 안내 받기" : "로그인"}</button>
        {authRecoveryEnabled && <button type="button" className="text-link auth-mode" disabled={busy} onClick={() => { setMode(mode === "login" ? "reset" : "login"); setError(""); setMessage(""); }}>{mode === "login" ? "비밀번호를 잊으셨나요?" : "로그인으로 돌아가기"}</button>}
      </form>}
    <span className="hint">작가님은 전달받은 전용 인터뷰 링크로 접속해주세요.</span>
  </div>;
}

type CallbackResult = { session: Session; type: "invite" | "recovery" | "magiclink" | "password" };
let callbackFlight: { key: string; result: Promise<CallbackResult> } | null = null;

function consumeAuthCallback(): Promise<CallbackResult> {
  const hash = window.location.hash.slice(1);
  const hashParams = new URLSearchParams(hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : hash.startsWith("/") ? "" : hash);
  const search = new URLSearchParams(window.location.search);
  const tokenHash = hashParams.get("token_hash") || search.get("token_hash") || "";
  const suppliedType = hashParams.get("type") || search.get("type") || (search.get("auth") === "recovery" ? "recovery" : "password");
  const key = tokenHash ? `${suppliedType}:${tokenHash}` : window.location.href;
  if (callbackFlight?.key === key) return callbackFlight.result;
  const result = (async (): Promise<CallbackResult> => {
    if (hashParams.has("error") || search.has("error")) throw new Error("설정 링크가 만료되었거나 사용할 수 없습니다. 운영 담당자에게 새 링크를 요청해주세요.");
    const client = getSupabase();
    if (!client) throw new Error("관리자 계정 연결 설정이 필요합니다. 운영 담당자에게 문의해주세요.");
    let session: Session | null = null;
    if (tokenHash) {
      if (suppliedType !== "invite" && suppliedType !== "recovery" && suppliedType !== "magiclink") throw new Error("계정 설정 링크의 종류를 확인할 수 없습니다.");
      const verification = await client.auth.verifyOtp({ token_hash: tokenHash, type: suppliedType });
      if (verification.error) throw new Error(authErrorMessage(verification.error));
      session = verification.data.session;
    } else {
      // Supabase processes its normal PKCE recovery callback before getSession resolves.
      const current = await client.auth.getSession();
      if (current.error) throw new Error(authErrorMessage(current.error));
      session = current.data.session;
    }
    if (!session) throw new Error("인증 상태를 확인할 수 없습니다. 전달받은 계정 설정 링크를 다시 열어주세요.");
    const clean = new URL(appUrl("/auth"));
    window.history.replaceState(null, "", clean.href);
    return { session, type: suppliedType === "invite" || suppliedType === "recovery" || suppliedType === "magiclink" ? suppliedType : "password" };
  })();
  callbackFlight = { key, result };
  // Deduplicate only while verification is in flight. Keeping a completed
  // invitation would let an old link reuse stale account details after logout.
  const release = () => { if (callbackFlight?.result === result) callbackFlight = null; };
  void result.then(release, release);
  return result;
}

export function AuthPage() {
  const [loading, setLoading] = useState(true);
  const [account, setAccount] = useState<CallbackResult | null>(null);
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  useEffect(() => {
    let alive = true;
    void consumeAuthCallback().then((result) => {
      if (!alive) return;
      if (result.type === "magiclink") { navigate("/admin", true); return; }
      setAccount(result);
    }).catch((failure: unknown) => { if (alive) setError(failure instanceof Error ? failure.message : "계정 설정 링크를 확인할 수 없습니다."); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);
  async function setNewPassword(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (password.length < 8) { setError("비밀번호를 8자 이상 입력해주세요."); return; }
    if (password !== confirmation) { setError("입력한 두 비밀번호가 일치하지 않습니다."); return; }
    const client = getSupabase();
    if (!client) return;
    setBusy(true); setError("");
    try {
      const current = await client.auth.getUser();
      if (current.error || !account || current.data.user?.id !== account.session.user.id) {
        setError("로그인 계정이 변경되었거나 인증이 만료되었습니다. 계정 설정 링크를 다시 확인해주세요.");
        return;
      }
      const { error: failure } = await client.auth.updateUser({ password });
      if (failure) setError(authErrorMessage(failure));
      else { setPassword(""); setConfirmation(""); setComplete(true); }
    } catch { setError("비밀번호를 변경하지 못했습니다. 인터넷 연결을 확인한 후 다시 시도해주세요."); }
    finally { setBusy(false); }
  }
  return <><BrandHeader /><main className="page-container"><section className="main-panel auth-page-panel">
    {loading ? <div className="loading-inline" role="status"><LoaderCircle className="spin" size={21} />계정 설정 링크를 확인하고 있습니다.</div> : <div className="login-state auth-login">
      <div className="login-icon">{complete ? <CheckCircle2 size={34} /> : <KeyRound size={34} />}</div>
      <h1>{complete ? "비밀번호가 설정되었습니다." : account?.type === "invite" ? "관리자 계정 시작하기" : "관리자 비밀번호 설정"}</h1>
      {account && !complete && <><p>{account.session.user.email}<br />앞으로 로그인할 때 사용할 비밀번호를 입력해주세요.</p><form className="auth-form" onSubmit={(event) => { void setNewPassword(event); }}>
        <div className="field"><label htmlFor="new-password">새 비밀번호</label><input id="new-password" className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} maxLength={128} autoComplete="new-password" placeholder="8자 이상 입력해주세요" required disabled={busy} /></div>
        <div className="field"><label htmlFor="confirm-password">새 비밀번호 확인</label><input id="confirm-password" className="input" type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} minLength={8} maxLength={128} autoComplete="new-password" placeholder="비밀번호를 한 번 더 입력해주세요" required disabled={busy} /></div>
        {error && <div className="error-box" role="alert"><AlertCircle size={18} />{error}</div>}
        <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>{busy && <LoaderCircle size={18} className="spin" />}비밀번호 설정</button>
      </form></>}
      {!account && error && <div className="error-box" role="alert"><AlertCircle size={18} />{error}</div>}
      {(complete || !account) && <a className="btn btn-primary" href={appUrl("/admin")}>관리자 페이지로 이동</a>}
    </div>}
  </section></main><PageFooter /></>;
}
