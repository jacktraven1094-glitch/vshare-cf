// Video Share on Cloudflare: serves the app and introduces devices to each other.
// Videos never pass through here.
import page from "./index.html";
import { DurableObject } from "cloudflare:workers";

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  live(id) {
    return this.ctx.getWebSockets(id).filter(w => w.readyState === 1 && w.deserializeAttachment().id === id);
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/check") {
      const code = (url.searchParams.get("code") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
      const on = code.length === 8 && this.live("vshare6-" + code).length > 0;
      return new Response("Code " + code + ": " + (on ? "CONNECTED" : "NOT connected"), { headers: { "Cache-Control": "no-store" } });
    }
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
    const id = url.searchParams.get("id") || "", token = url.searchParams.get("token") || "";
    if (!/^[A-Za-z0-9-]{4,80}$/.test(id) || !token || token.length > 80) return new Response("Bad request", { status: 400 });
    const [client, server] = Object.values(new WebSocketPair());
    const old = this.live(id);
    if (old.some(w => w.deserializeAttachment().token !== token)) {
      server.accept();
      server.send(JSON.stringify({ type: "taken" }));
      server.close(1000, "taken");
    } else {
      // Same device coming back: drop the stale connection.
      for (const w of old) { w.serializeAttachment({ id: "", token: "" }); w.close(4000, "replaced"); }
      this.ctx.acceptWebSocket(server, [id]);
      server.serializeAttachment({ id, token });
      server.send(JSON.stringify({ type: "open" }));
    }
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > 30000) return;
    let m;
    try { m = JSON.parse(message); } catch (e) { return; }
    const from = ws.deserializeAttachment().id;
    if (!from || !["offer", "answer", "ice"].includes(m.type)) return;
    const target = this.live(String(m.to))[0];
    if (!target) return ws.send(JSON.stringify({ type: "peer-unavailable", cid: m.cid }));
    target.send(JSON.stringify({ type: m.type, cid: m.cid, data: m.data, label: m.label, from }));
  }
  webSocketClose(ws) { try { ws.close(1000); } catch (e) {} }
  webSocketError(ws) { try { ws.close(1011); } catch (e) {} }
}

const MANIFEST = "{\"id\":\"./\",\"name\":\"Video Share\",\"short_name\":\"Video Share\",\"start_url\":\"./\",\"scope\":\"./\",\"display\":\"standalone\",\"background_color\":\"#111214\",\"theme_color\":\"#1d5fd1\",\"icons\":[{\"src\":\"icon-192.png\",\"sizes\":\"192x192\",\"type\":\"image/png\",\"purpose\":\"any\"},{\"src\":\"icon-192.png\",\"sizes\":\"192x192\",\"type\":\"image/png\",\"purpose\":\"maskable\"},{\"src\":\"icon-512.png\",\"sizes\":\"512x512\",\"type\":\"image/png\",\"purpose\":\"any\"},{\"src\":\"icon-512.png\",\"sizes\":\"512x512\",\"type\":\"image/png\",\"purpose\":\"maskable\"}]}";
const SW = "self.addEventListener('fetch',()=>{});";
const ICONS = { "/icon-192.png": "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", "/icon-512.png": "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3iR55acHtz63538/nLt8ZTNNU5/zgUESAAbq9LF3aStdc2zs7awBwAAJAANi7IWyEQAGwdgLJSQA9JexF0pLAOgjYy+UmQDQF8ZeKD8BoMeMvVAVAkAvGXuhQgSA3jj2i3+ypOnKXqgMAaAHsrxI02RJK3VlL1SIALBYeV6MLW9+cGD+9/7yF2++O+PKXqiKdOPXd1XltVJCaZrMHS1umFi+Z//8/+yZWzvWuY2zG/hDJTgCYFGKIlm6JP3Zfx1qNdMrVh27pQ9QEQLAYhVFsnxpo0gS7/5QLQJADzjnA1XUqOKLBmDxBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgKAEACEoAAIISAICgBAAgqP8DKwEA9gMBQccAAAAASUVORK5CYII=" };
const reply = (body, type) => new Response(body, { headers: { "Content-Type": type, "Cache-Control": "no-cache" } });

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/ws" || path === "/check") return env.HUB.get(env.HUB.idFromName("hub")).fetch(request);
    if (path === "/manifest.json") return reply(MANIFEST, "application/manifest+json");
    if (path === "/sw.js") return reply(SW, "text/javascript");
    if (ICONS[path]) return reply(Uint8Array.from(atob(ICONS[path]), c => c.charCodeAt(0)), "image/png");
    return reply(page, "text/html; charset=utf-8");
  }
};
