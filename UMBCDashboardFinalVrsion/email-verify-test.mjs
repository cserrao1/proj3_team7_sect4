// Email confirmation test: runs the real API (createApp) against an in-memory fake repo, and the real
// mailer against a local stand-in for Gmail. Needs no database or internet and sends no real email.
// Run with: node email-verify-test.mjs
import http from "node:http";
import net from "node:net";
import tls from "node:tls";
import { createApp } from "./server/app.js";
import { hashPassword, hashToken } from "./server/auth.js";
import { sendVerificationEmail } from "./server/mailer.js";
import { publicAddress } from "./server/public-url.js";

const DEPTS = ["Department 1", "Department 2"];
const users = new Map(); // username_key -> user row
const sessions = new Map();
const audit = [];
let nextId = 1;

const byId = (id) => [...users.values()].find((u) => u.id === id);
const copy = (u) => (u ? { ...u } : null);
const repo = {
  countUsers: async () => users.size,
  countAdmins: async () => [...users.values()].filter((u) => u.role === "admin").length,
  createUser: async ({ key, ...u }) => {
    if (users.has(key) || (u.email && [...users.values()].some((x) => x.email === u.email))) return null;
    const id = nextId++;
    users.set(key, { ...u, id, emailVerifiedAt: null });
    return id;
  },
  findUserByKey: async (key) => copy(users.get(key)),
  findUserByEmail: async (email) => copy([...users.values()].find((u) => u.email === email)),
  findUserByVerifyToken: async (hash) => copy([...users.values()].find((u) => u.verifyTokenHash === hash)),
  setVerification: async (id, v) => Object.assign(byId(id), { email: v.email, verifyTokenHash: v.tokenHash, verifyExpiresAt: v.expiresAt, verifySentAt: v.sentAt }),
  markEmailVerified: async (id) => { byId(id).emailVerifiedAt = new Date(); },
  listUsers: async () => [...users.values()].map(({ hash, ...u }) => ({ ...u })),
  deleteUserByKey: async (key) => users.delete(key),
  createSession: async (hash, userId) => sessions.set(hash, userId),
  findSession: async (hash) => copy(byId(sessions.get(hash))),
  deleteSession: async (hash) => sessions.delete(hash),
  listDepartments: async () => DEPTS.map((name, i) => ({ id: i + 1, name })),
  listResources: async () => [],
  addAudit: async (entry) => audit.push(entry),
};

const outbox = [];
let mailBroken = false;
const sendVerification = async (message) => {
  if (mailBroken) throw new Error("SMTP 535: pretend failure");
  outbox.push(message);
};

async function start(config) {
  const server = http.createServer(createApp({ repo, config }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (cookie, method, path, body) => {
    const headers = cookie ? { cookie } : {};
    if (method !== "GET") headers["content-type"] = "application/json";
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => null), cookie: res.headers.get("set-cookie")?.split(";")[0] || null };
  };
  return { call, close: () => server.close() };
}

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${JSON.stringify(detail)}`}`);
}

const on = await start({ sendVerification });
const off = await start({});
const password = "a-long-password";
const signup = (fields, app = on) => app.call(null, "POST", "/api/auth/signup", { password, fullName: "Some Person", department: "Department 1", ...fields });
const login = (username, app = on, pw = password) => app.call(null, "POST", "/api/auth/login", { username, password: pw });
const verify = (token) => on.call(null, "POST", "/api/auth/verify-email", { token });
const resend = (username, extra = {}) => on.call(null, "POST", "/api/auth/resend-verification", { username, password, ...extra });
const longAgo = (key) => { users.get(key).verifySentAt = new Date(Date.now() - 120000); };
const expire = (key) => { users.get(key).verifyExpiresAt = new Date(Date.now() - 1000); };

// ---------- turning it on and off ----------
let r = await on.call(null, "GET", "/api/catalog");
check("catalog says email confirmation is on", r.data.emailVerification === true, r.data);
r = await off.call(null, "GET", "/api/catalog");
check("catalog says nothing when it is off", !("emailVerification" in r.data), r.data);

r = await signup({ username: "boss" });
check("the first (admin) account needs no email and is logged in", r.status === 201 && !!r.cookie && outbox.length === 0, r);
const admin = r.cookie;

// ---------- sign-up ----------
for (const [label, email] of [["missing", undefined], ["no domain", "ann@local"], ["angle brackets", "<ann@umbc.edu>"], ["header injection", "ann@umbc.edu\r\nBcc: x@evil.com"], ["two addresses", "a@umbc.edu,b@umbc.edu"], ["too long", `${"a".repeat(190)}@umbc.edu`]]) {
  r = await signup({ username: "ann", email });
  check(`email refused: ${label}`, r.status === 400 && !users.has("ann") && outbox.length === 0, r);
}
r = await signup({ username: "ann", email: "  Ann@UMBC.edu " });
check("sign-up asks to check email and does not log in", r.status === 201 && r.data.needsVerification === true && r.data.email === "ann@umbc.edu" && !r.cookie, r);
const first = outbox.at(-1);
check("a link was sent to the lower-cased address", first?.to === "ann@umbc.edu" && first.username === "ann" && first.token.length > 30, first);
check("only the token's hash is stored", users.get("ann").verifyTokenHash === hashToken(first.token) && !JSON.stringify(users.get("ann")).includes(first.token));

r = await login("ann");
check("login before confirming is refused", r.status === 403 && r.data.needsVerification === true && !r.cookie, r);
r = await login("ann", on, "wrong-password");
check("a wrong password reveals nothing about the account", r.status === 401 && !r.data.email && !r.data.needsVerification, r);
r = await signup({ username: "ann2", email: "ann@umbc.edu" });
check("one account per email", r.status === 409 && !users.has("ann2"), r);

// ---------- the link ----------
r = await verify("nonsense");
check("a made-up token is refused", r.status === 400, r);
r = await verify(first.token);
check("the real link confirms, without logging in", r.status === 200 && r.data.username === "ann" && !r.cookie, r);
r = await verify(first.token);
check("using the link twice is fine", r.status === 200, r);
r = await login("ann");
check("after confirming, login works", r.status === 200 && !!r.cookie, r);
const ann = r.cookie;
r = await resend("ann");
check("no new link for a confirmed account", r.status === 409, r);

// ---------- expiry and resend ----------
await signup({ username: "bob", email: "bbo@umbc.edu" }); // mistyped on purpose
const typo = outbox.at(-1);
r = await resend("bob");
check("a second email within a minute is refused", r.status === 429 && outbox.at(-1) === typo, r);
longAgo("bob");
r = await resend("bob", { password: "wrong-password" });
check("resend needs the password", r.status === 401, r);
r = await resend("bob", { email: "ann@umbc.edu" });
check("resend can't move to someone else's email", r.status === 409 && users.get("bob").email === "bbo@umbc.edu", r);
r = await resend("bob", { email: "bob@umbc.edu" });
check("resend with a corrected address", r.status === 200 && outbox.at(-1).to === "bob@umbc.edu" && users.get("bob").email === "bob@umbc.edu", r);
const second = outbox.at(-1);
r = await verify(typo.token);
check("the link sent to the wrong address stops working", r.status === 400, r);
expire("bob");
r = await verify(second.token);
check("an expired link is refused", r.status === 400, r);
longAgo("bob");
await resend("bob");
r = await verify(outbox.at(-1).token);
check("a fresh link after expiry works", r.status === 200, r);

await signup({ username: "squat", email: "carol@umbc.edu" });
r = await signup({ username: "carol", email: "carol@umbc.edu" });
check("an unexpired sign-up holds its email", r.status === 409, r);
expire("squat");
r = await signup({ username: "carol", email: "carol@umbc.edu" });
check("an expired one gives up its email", r.status === 201 && !users.has("squat") && users.has("carol"), r);
expire("carol");
r = await signup({ username: "carol", email: "carol2@umbc.edu" });
check("an expired one gives up its username", r.status === 201 && users.get("carol").email === "carol2@umbc.edu", r);

// ---------- mail failure ----------
mailBroken = true;
r = await signup({ username: "dave", email: "dave@umbc.edu" });
check("if the email can't be sent, no account is left behind", r.status === 502 && !users.has("dave") && !/535/.test(r.data.error), r);
mailBroken = false;
r = await signup({ username: "dave", email: "dave@umbc.edu" });
check("and signing up again works", r.status === 201, r);

// ---------- admin ----------
r = await on.call(admin, "GET", "/api/users");
const row = (name) => r.data.users.find((u) => u.name === name);
check("Users page shows who is still waiting", row("dave")?.emailPending === true && row("ann")?.emailPending === false && !("email" in row("boss")), r.data);
r = await on.call(ann, "GET", "/api/collab/people");
check("accounts still waiting aren't offered for messages", r.status === 200 && !r.data.people.some((p) => p.name === "dave"), r.data);
r = await on.call(ann, "POST", "/api/users/dave/confirm-email", {});
check("only an admin can confirm by hand", r.status === 403, r);
r = await on.call(admin, "POST", "/api/users/dave/confirm-email", {});
check("admin confirms by hand, and it is logged", r.status === 200 && audit.at(-1)?.action === "user.confirm-email", r);
r = await login("dave");
check("that account can now log in", r.status === 200, r);

// ---------- older accounts, and switching it off ----------
users.set("oldtimer", { id: nextId++, name: "oldtimer", role: "department_worker", department: "Department 1", hash: await hashPassword(password) });
r = await login("oldtimer");
check("an account made before this has no email and logs in as before", r.status === 200, r);
r = await signup({ username: "erin" }, off);
check("with it off, sign-up logs in at once", r.status === 201 && !!r.cookie && users.get("erin").email === null, r);
await signup({ username: "frank", email: "frank@umbc.edu" });
r = await login("frank", off);
check("switching it off doesn't let unconfirmed accounts in", r.status === 403, r);

on.close();
off.close();

// ---------- the real mailer against a stand-in for Gmail ----------
let behaviour = "ok";
let commands = [];
let message = "";
const smtp = net.createServer((sock) => {
  let buffer = "";
  let inData = false;
  let auth = 0;
  sock.on("error", () => {});
  sock.write("220 fake ready\r\n");
  sock.on("data", (chunk) => {
    buffer += chunk;
    if (inData) {
      if (!buffer.endsWith("\r\n.\r\n")) return;
      message = buffer;
      buffer = "";
      inData = false;
      return sock.write("250 queued\r\n");
    }
    if (!buffer.endsWith("\r\n")) return;
    const line = buffer.trim();
    buffer = "";
    commands.push(line);
    if (behaviour === "hang-up") return sock.destroy();
    if (line.startsWith("EHLO")) sock.write("250-fake\r\n250 AUTH LOGIN\r\n");
    else if (line === "AUTH LOGIN") sock.write("334 user?\r\n");
    else if (auth === 0 && commands.at(-2) === "AUTH LOGIN") { auth = 1; sock.write("334 password?\r\n"); }
    else if (auth === 1) { auth = 2; sock.write(behaviour === "bad-password" ? "535 bad credentials\r\n" : "235 ok\r\n"); }
    else if (line === "DATA") { inData = true; sock.write("354 go\r\n"); }
    else if (line === "QUIT") sock.end("221 bye\r\n");
    else sock.write("250 ok\r\n");
  });
});
await new Promise((resolve) => smtp.listen(0, "127.0.0.1", resolve));
const realConnect = tls.connect;
tls.connect = () => {
  const socket = net.connect(smtp.address().port, "127.0.0.1");
  socket.once("connect", () => socket.emit("secureConnect"));
  return socket;
};
const mail = (username = "ann") => {
  commands = [];
  return sendVerificationEmail({ gmailUser: "sender@gmail.com", gmailAppPassword: "abcd efgh ijkl mnop", appUrl: "https://example.test/", to: "ann@umbc.edu", username, token: "TOKEN123" })
    .then(() => "sent", (err) => err.message);
};

let result = await mail();
check("mailer delivers to the right address", result === "sent" && commands.includes("RCPT TO:<ann@umbc.edu>"), { result, commands });
check("the email has the confirmation link", message.includes("https://example.test/verify-email?token=TOKEN123") && message.includes("Hi ann,"), message.slice(0, 400));
result = await mail("www.evil.example");
check("a username that looks like a link isn't repeated in the email", result === "sent" && !message.includes("evil") && message.includes("Hi there,"), result);
behaviour = "bad-password";
result = await mail();
check("a wrong app password is reported as an error", /535/.test(result), result);
behaviour = "hang-up";
result = await mail();
check("a dropped connection is an error, not a hang", /closed|reset|EPIPE/i.test(result), result);

tls.connect = realConnect;
smtp.close();

// ---------- where the emailed link points, with and without a tunnel ----------
let tunnelHost = "quiet-river-demo.trycloudflare.com";
const cloudflared = http.createServer((req, res) => res.end(JSON.stringify({ hostname: tunnelHost })));
await new Promise((resolve) => cloudflared.listen(0, "127.0.0.1", resolve));
const running = { ports: [cloudflared.address().port] };
const live = `https://${tunnelHost}`;
const at = (appUrl, options = running) => publicAddress(appUrl, options);

check("blank APP_URL uses the running tunnel", (await at("")) === live);
check("a localhost APP_URL uses the running tunnel", (await at("http://localhost:5173")) === live);
check("yesterday's tunnel address is replaced by today's", (await at("https://old-words.trycloudflare.com")) === live);
check("a fixed address is kept", (await at("https://dashboard.example.edu")) === "https://dashboard.example.edu");
tunnelHost = "";
check("a tunnel with no address yet falls back", (await at("")) === "http://localhost:5173");
tunnelHost = "evil.example.com";
check("only trycloudflare.com addresses are accepted", (await at("")) === "http://localhost:5173");
cloudflared.closeAllConnections();
await new Promise((resolve) => cloudflared.close(resolve));
check("no tunnel running falls back", (await at("http://localhost:4173")) === "http://localhost:4173");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
