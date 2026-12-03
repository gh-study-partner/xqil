// GET /api/health  -> confirms the server is reachable and whether Upstash Redis is connected.
// Never returns secrets. Uses only built-in fetch (no dependencies, nothing to install).
module.exports = async (req, res) => {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  const out = { ok: true, time: new Date().toISOString(), redis: "not configured" };
  if (url && token) {
    try {
      const r = await fetch(url.replace(/\/$/, "") + "/ping", { headers: { Authorization: "Bearer " + token } });
      const j = await r.json();
      out.redis = j && j.result === "PONG" ? "connected" : "error";
    } catch (e) { out.redis = "unreachable"; }
  }
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(out);
};
