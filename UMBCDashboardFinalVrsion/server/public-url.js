// Works out the address that emailed links point to, at the moment an email is sent:
//   1. APP_URL, if it is a fixed public address (your own domain, or a named tunnel).
//   2. Otherwise the running Cloudflare quick tunnel. Its address changes every time it starts, so we
//      ask cloudflared on this computer for it.
//   3. Otherwise APP_URL, or http://localhost:5173.
// The address is never taken from the incoming request, which anyone can fake.

const TEMPORARY = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.trycloudflare\.com)(:\d+)?(\/|$)/i;
const METRICS_PORTS = [20241, 20242, 20243, 20244, 20245]; // where cloudflared listens by default

export const onlyThisComputer = (url) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url);

export async function publicAddress(appUrl, { ports = METRICS_PORTS } = {}) {
  const set = String(appUrl || "").trim();
  if (set && !TEMPORARY.test(set)) return set;
  for (const port of ports) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/quicktunnel`, { signal: AbortSignal.timeout(1000) });
      const { hostname } = await res.json();
      if (/^[a-z0-9-]+\.trycloudflare\.com$/i.test(hostname)) return `https://${hostname}`;
    } catch {
      // nothing (or something else) on this port
    }
  }
  return set || "http://localhost:5173";
}
