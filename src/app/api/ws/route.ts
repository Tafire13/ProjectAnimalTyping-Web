import { upgradeWebSocket } from "@vercel/functions";
import { getGameHub } from "@/server/game/hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  const upgrade = request.headers.get("upgrade");
  if (upgrade?.toLowerCase() !== "websocket") {
    return new Response("Expected a WebSocket upgrade request.", {
      status: 426,
      headers: { "Cache-Control": "no-store" },
    });
  }

  return upgradeWebSocket(
    (ws) => {
      getGameHub().attach(ws);
    },
    { maxPayload: 8192 },
  );
}
