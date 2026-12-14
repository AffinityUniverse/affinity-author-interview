export function assetUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\/+/, "")}`;
}

export function appUrl(route = "/admin"): string {
  const base = new URL(import.meta.env.BASE_URL, window.location.origin);
  base.hash = route.startsWith("/") ? route : `/${route}`;
  return base.href;
}

export function navigate(route: string, replace = false) {
  const url = appUrl(route);
  if (replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
  window.dispatchEvent(new Event("app:navigate"));
}

export function authRedirectUrl(): string {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin);
  url.searchParams.set("auth", "recovery");
  return url.href;
}
