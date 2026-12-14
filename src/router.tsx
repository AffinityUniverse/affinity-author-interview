import { lazy, Suspense, useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { BrandHeader, PageFooter } from "@/components/interview/brand";
import { getSupabase } from "@/lib/client/auth";
import { appUrl, navigate } from "@/lib/client/navigation";

const AdminDashboard = lazy(() => import("@/components/interview/admin"));
const Writer = lazy(() => import("@/components/interview/writer").then((module) => ({ default: module.Writer })));
const AuthPage = lazy(() => import("@/components/interview/auth").then((module) => ({ default: module.AuthPage })));

type Route = { page: "admin" | "auth" | "unknown" } | { page: "writer"; token: string };

function readRoute(): Route {
  const hash = window.location.hash.slice(1);
  const search = new URLSearchParams(window.location.search);
  if (hash.startsWith("/auth") || search.get("auth") === "recovery" || search.has("code") || /(?:^|&)access_token=/.test(hash) || /(?:^|&)error_description=/.test(hash)) return { page: "auth" };
  if (!hash || hash === "/" || hash === "/admin" || hash.startsWith("/admin?")) return { page: "admin" };
  const writer = /^\/i\/([^/?#]+)\/?$/.exec(hash);
  if (writer) {
    try { return { page: "writer", token: decodeURIComponent(writer[1]) }; } catch { return { page: "unknown" }; }
  }
  return { page: "unknown" };
}

function LoadingPage() {
  return <><BrandHeader /><main className="page-container"><section className="main-panel"><div className="loading-inline" role="status"><LoaderCircle size={21} className="spin" />페이지를 불러오고 있습니다.</div></section></main></>;
}

/** Remounting on account change prevents a previous administrator's rows remaining in memory. */
function AdminRoute() {
  const [identity, setIdentity] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const client = getSupabase();
    if (!client) { setIdentity("unconfigured"); return; }
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (!alive) return;
      if (event === "PASSWORD_RECOVERY") { navigate("/auth", true); return; }
      setIdentity(session?.user.id || "anonymous");
    });
    void client.auth.getSession().then(({ data }) => { if (alive) setIdentity(data.session?.user.id || "anonymous"); });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);
  return identity === null ? <LoadingPage /> : <AdminDashboard key={identity} />;
}

export function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  useEffect(() => {
    const changed = () => setRoute(readRoute());
    window.addEventListener("hashchange", changed);
    window.addEventListener("popstate", changed);
    window.addEventListener("app:navigate", changed);
    return () => {
      window.removeEventListener("hashchange", changed);
      window.removeEventListener("popstate", changed);
      window.removeEventListener("app:navigate", changed);
    };
  }, []);
  useEffect(() => { document.title = route.page === "admin" ? "작가 인터뷰 관리 | Affinity Universe" : route.page === "auth" ? "관리자 계정 설정 | Affinity Universe" : "작가 인터뷰 | Affinity Universe"; }, [route.page]);
  return <Suspense fallback={<LoadingPage />}>
    {route.page === "writer" ? <Writer key={route.token} token={route.token} /> : route.page === "auth" ? <AuthPage /> : route.page === "admin" ? <AdminRoute /> : <><BrandHeader /><main className="page-container"><section className="main-panel"><div className="login-state auth-login"><h1>페이지를 찾을 수 없습니다.</h1><p>전달받은 인터뷰 링크를 다시 확인해주세요.</p><a className="btn" href={appUrl("/admin")}>관리자 페이지</a></div></section></main><PageFooter /></>}
  </Suspense>;
}
