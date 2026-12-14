import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const base = env.VITE_BASE_PATH || "/affinity-author-interview/";
  if (!/^\/[A-Za-z0-9/_-]*$/.test(base)) throw new Error("VITE_BASE_PATH must be an absolute URL path such as /affinity-author-interview/.");
  const publicKey = env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || "";
  if (publicKey.startsWith("sb_secret_")) throw new Error("A Supabase secret key must never be included in a VITE_ variable.");
  if (publicKey.split(".").length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(publicKey.split(".")[1], "base64url").toString("utf8"));
      if (payload.role !== "anon") throw new Error("Only the legacy anon JWT may be included in a VITE_ variable; user tokens and service_role keys must remain private.");
    } catch (error) {
      if (error instanceof Error && error.message.includes("service_role")) throw error;
      throw new Error("The legacy Supabase anon key is not a valid JWT.");
    }
  } else if (publicKey && !publicKey.startsWith("sb_publishable_")) {
    throw new Error("Use a Supabase publishable key or a legacy anon key for the frontend.");
  }
  return {
    base: base.endsWith("/") ? base : `${base}/`,
    plugins: [react()],
    resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
    server: { host: "0.0.0.0", allowedHosts: ["terminal.local"], strictPort: true },
    preview: { host: "0.0.0.0", allowedHosts: ["terminal.local"] },
    build: { outDir: "dist", emptyOutDir: true, sourcemap: false },
  };
});
