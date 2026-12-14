import type { SupabaseClient } from "@supabase/supabase-js";
import { InterviewService } from "./service.ts";
import { ApiError } from "./errors.ts";
import { corsHeaders, errorResponse, json, readJson, readPhoto, withHeaders } from "./http.ts";

export function createHandler(client: SupabaseClient, apiBase: string) {
  const service = new InterviewService(client, apiBase.replace(/\/$/, ""));
  return async (request: Request): Promise<Response> => {
    let cors: Record<string, string> = {};
    try {
      const config = await service.config();
      cors = corsHeaders(request, config.allowed_origins);
      if (request.method === "OPTIONS") return withHeaders(new Response(null, { status: 204 }), cors);
      const url = new URL(request.url);
      const marker = url.pathname.indexOf("/api/");
      const path = marker >= 0 ? url.pathname.slice(marker) : url.pathname;
      const method = request.method;
      let result: Response;
      if (path === "/api/session" && method === "GET") {
        result = json(await service.session(request, config));
      } else if (path === "/api/setup" && method === "POST") {
        result = json(await service.setup(await readJson(request, 8 * 1024)));
      } else if (path === "/api/interviews" && (method === "GET" || method === "POST")) {
        const admin = (await service.admin(request, config))!;
        result = method === "GET"
          ? json({ interviews: await service.list(admin, url.searchParams.get("includeArchived") === "1") })
          : json({ interview: await service.create(admin, await readJson(request)) }, 201);
      } else if (/^\/api\/interviews\/[^/]+$/.test(path) && (method === "GET" || method === "PATCH")) {
        const admin = (await service.admin(request, config))!;
        const id = path.split("/")[3];
        result = method === "GET" ? json({ interview: await service.getOwned(admin, id) })
          : json({ interview: await service.updateOwned(admin, id, await readJson(request)) });
      } else {
        const match = /^\/api\/i\/([^/]+)(?:\/(save|submit|photos)(?:\/([^/]+))?)?$/.exec(path);
        if (!match) throw new ApiError(404, "페이지를 찾을 수 없습니다.", "NOT_FOUND");
        const [, token, action, photoId] = match;
        if (!action && method === "GET") result = json({ interview: await service.read(token) });
        else if ((action === "save" || action === "submit") && !photoId && method === "POST") {
          result = json({ interview: await service.save(token, await readJson(request), action === "submit") });
        } else if (action === "photos" && !photoId && method === "POST") {
          result = json({ interview: await service.addPhoto(token, await readPhoto(request)) }, 201);
        } else if (action === "photos" && photoId && method === "DELETE") {
          result = json({ interview: await service.removePhoto(token, photoId) });
        } else if (action === "photos" && photoId && method === "GET") {
          const admin = request.headers.has("authorization") ? await service.admin(request, config, false) : null;
          result = await service.photo(token, photoId, url.searchParams.has("download"), admin);
        } else throw new ApiError(405, "지원하지 않는 요청입니다.", "METHOD_NOT_ALLOWED");
      }
      return withHeaders(result, cors);
    } catch (error) { return withHeaders(errorResponse(error), cors); }
  };
}
