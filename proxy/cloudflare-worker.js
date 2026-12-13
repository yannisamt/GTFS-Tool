/* Proxy CORS à déployer sur Cloudflare Workers (si l'application est hébergée en ligne).
   Variables à définir :
     ALLOWED_ORIGIN = https://votre-site.example
     ALLOWED_HOSTS  = transport.data.gouv.fr,proxy.transport.data.gouv.fr,static.data.gouv.fr
   Adresse à saisir dans l'application : https://<worker>.workers.dev/?url={url}
   L'en-tête Origin peut être falsifié hors navigateur : la liste des hôtes est la vraie protection. */
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    if (origin !== env.ALLOWED_ORIGIN) return new Response("origine refusée", { status: 403 });
    const cors = { "Access-Control-Allow-Origin": origin, "Vary": "Origin" };
    if (request.method === "OPTIONS") return new Response(null, { headers: { ...cors, "Access-Control-Allow-Headers": request.headers.get("Access-Control-Request-Headers") || "" } });
    if (request.method !== "GET") return new Response("méthode refusée", { status: 405, headers: cors });
    const hosts = (env.ALLOWED_HOSTS || "").split(",").map((h) => h.trim());
    const headers = new Headers(request.headers);
    for (const h of ["origin", "referer", "cookie", "host"]) headers.delete(h);
    let target = new URL(request.url).searchParams.get("url") || "", first = null;
    for (let hop = 0; hop < 5; hop++) {
      let url;
      try { url = new URL(target); } catch { return new Response("url invalide", { status: 400, headers: cors }); }
      if (!/^https?:$/.test(url.protocol) || !hosts.includes(url.hostname)) return new Response("hôte non autorisé : " + url.hostname, { status: 403, headers: cors });
      first ||= url.hostname;
      /* les clés d'API ne suivent pas une redirection vers un autre hôte */
      const res = await fetch(url, { headers: url.hostname === first ? headers : {}, redirect: "manual" });
      if (res.status >= 300 && res.status < 400 && res.headers.get("Location")) { target = new URL(res.headers.get("Location"), url).href; continue; }
      return new Response(res.body, { status: res.status, headers: { ...cors, "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff" } });
    }
    return new Response("trop de redirections", { status: 502, headers: cors });
  },
};
