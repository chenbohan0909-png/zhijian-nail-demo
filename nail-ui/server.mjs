import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
const routes = {
  GET: /^(demo\/bootstrap|works|assets(\/[a-f0-9-]+)?|designs(\/[a-f0-9-]+)?|try-ons(\/(capabilities|[a-f0-9-]+))?|comparison|(merchant\/)?inquiries(\/[a-f0-9-]+)?|tasks\/(config|[a-f0-9-]+))$/,
  POST: /^(demo\/sessions|assets(\/[a-f0-9-]+\/locate)?|designs(\/[a-f0-9-]+\/(colors|shape|charms))?|estimates|try-ons(\/(prepare|[a-f0-9-]+\/refresh))?|inquiry-previews|inquiries(\/[a-f0-9-]+\/selection)?|merchant\/items\/[a-f0-9-]+\/replies|tasks)$/,
  PUT: /^slots\/[AB]$/,
  DELETE: /^assets\/[a-f0-9-]+$/,
};
export function frontend(
  origin = "http://127.0.0.1:4317",
  cookieName = "studio_demo",
) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error("Loopback only");
  return createServer(async (q, r) => {
    const host = "127.0.0.1:" + q.socket.localPort;
    r.setHeader("Cache-Control", "no-store");
    r.setHeader("X-Content-Type-Options", "nosniff");
    r.setHeader("X-Frame-Options", "DENY");
    if (
      q.headers.host !== host ||
      (q.method !== "GET" && q.headers.origin !== "http://" + host)
    )
      return r.writeHead(403).end();
    try {
      const [name] = q.url.split("?");
      if (name.startsWith("/api/v1/")) {
        if (!routes[q.method]?.test(name.slice(8)))
          return r.writeHead(404).end();
        const headers = { origin };
        // Keep the two local demonstration tabs in independent backend sessions.
        const sessionCookie = q.headers["x-studio-view"] === "merchant"
          ? cookieName + "_merchant" : cookieName;
        const token = q.headers.cookie
          ?.split("; ")
          .find((x) => x.startsWith(sessionCookie + "="))
          ?.split("=")[1];
        if (token && /^[a-f0-9-]+$/.test(token))
          headers.cookie = "nail=" + token;
        for (const h of ["content-type", "x-csrf-token", "idempotency-key"])
          if (q.headers[h]) headers[h] = q.headers[h];
        const chunks = [];
        let size = 0;
        for await (const chunk of q) {
          size += chunk.length;
          if (size > (name === "/api/v1/assets" ? 25 * 1024 * 1024 : 8192))
            return r.writeHead(413).end();
          chunks.push(chunk);
        }
        const res = await fetch(origin + q.url, {
          method: q.method,
          headers,
          body: size ? Buffer.concat(chunks) : undefined,
          signal: AbortSignal.timeout(name.endsWith("/locate") || name === "/api/v1/assets" ? 65000 : 20000),
          redirect: "error",
        });
        const cookie = res.headers.get("set-cookie");
        if (cookie?.startsWith("nail="))
          r.setHeader("Set-Cookie", cookie.replace(/^nail=/, sessionCookie + "="));
        const body = Buffer.from(await res.arrayBuffer());
        return r
          .writeHead(res.status, {
            "Content-Type":
              res.headers.get("content-type") || "application/octet-stream",
          })
          .end(body);
      }
      const file = name === "/" ? "/index.html" : name;
      if (
        q.method !== "GET" ||
        !/^\/[A-Za-z0-9.-]+\.(html|js|css|jpg|png|svg)$/.test(file)
      )
        return r.writeHead(404).end();
      const bytes = await readFile(new URL("public" + file, import.meta.url));
      r.setHeader(
        "Content-Type",
        {
          ".js": "text/javascript",
          ".css": "text/css",
          ".html": "text/html",
          ".jpg": "image/jpeg",
          ".png": "image/png",
          ".svg": "image/svg+xml",
        }[extname(file)],
      );
      r.end(bytes);
    } catch {
      r.writeHead(q.url.startsWith("/api/") ? 502 : 404).end();
    }
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4328);
  frontend().listen(port, "127.0.0.1", () =>
    console.log("http://127.0.0.1:" + port),
  );
}
