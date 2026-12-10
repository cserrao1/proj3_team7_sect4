// Collaboration page API test: runs the real API (createApp) against an in-memory stand-in database,
// so it needs nothing running. Run with: node collaboration-test.mjs   (also part of npm test)
//   1. Admins, heads and workers may use it (guests 403; logged out 401).
//   2. Channels: General + one per active department (a worker only gets General and their own
//      department's); messages are shared and come back in order.
//   3. Direct messages are readable only by the two people in them.
//   4. Bad input is refused (empty, too long, no target, both targets, yourself, unknown channel/person,
//      a worker or guest as the recipient) and nothing is stored.
//   5. "after" only returns newer messages; people lists never contain hashes or the caller.
import http from "node:http";
import { createApp } from "./server/app.js";
import { hashToken } from "./server/auth.js";

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

const departments = ["Department 1", "Retriever Care"].map((name, i) => ({ id: i + 1, name, active: 1 }));
const USERS = {
  admin: { id: 1, name: "admin1", role: "admin", fullName: "Ada Admin", department: null },
  head1: { id: 2, name: "head1", role: "department_head", fullName: "Hal Head", department: "Retriever Care" },
  head2: { id: 3, name: "head2", role: "department_head", fullName: "Hana Head", department: "Department 1" },
  worker: { id: 4, name: "worker1", role: "department_worker", fullName: "Wes Worker", department: "Retriever Care" },
  worker2: { id: 6, name: "worker2", role: "department_worker", fullName: "Wen Worker", department: "Department 1" },
  guest: { id: 5, name: "guest1", role: "guest", fullName: "Gia Guest", department: null },
};
const messages = [];
const rowOf = (m) => ({ id: m.id, sender_id: m.senderId, username: Object.values(USERS).find((u) => u.id === m.senderId)?.name ?? null, full_name: Object.values(USERS).find((u) => u.id === m.senderId)?.fullName ?? null, body: m.body, created_at: m.created });
const newest = (rows, limit, afterId) => (afterId ? rows.filter((r) => r.id > afterId).slice(0, limit) : rows.slice(-limit));

const repo = {
  findSession: async (h) => Object.values(USERS).find((u) => hashToken(`t-${u.name}`) === h) || null,
  findUserByKey: async (key) => Object.values(USERS).find((u) => u.name.toLowerCase() === key) || null,
  listUsers: async () => Object.values(USERS).map(({ id, name, role, fullName, department }) => ({ id, name, role, fullName, department, requestedRole: null })),
  listDepartments: async () => departments,
  listResources: async () => [],
  async addMessage({ senderId, channel = null, recipientId = null, body }) {
    const id = messages.length + 1;
    messages.push({ id, senderId, channel, recipientId, body, created: new Date() });
    return id;
  },
  async listChannelMessages({ channel, afterId = 0, limit = 100 }) {
    return newest(messages.filter((m) => m.channel === channel).map(rowOf), limit, afterId);
  },
  async listDirectMessages({ userA, userB, afterId = 0, limit = 100 }) {
    return newest(messages.filter((m) => m.channel === null && ((m.senderId === userA && m.recipientId === userB) || (m.senderId === userB && m.recipientId === userA))).map(rowOf), limit, afterId);
  },
};
const server = http.createServer(createApp({ repo }));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
async function call(who, method, path, body) {
  const headers = who ? { cookie: `sid=t-${USERS[who].name}` } : {};
  if (method !== "GET") headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, data, text };
}

// ---------- 1. who may use it ----------
for (const [who, path] of [["guest", "/api/collab/channels"], ["guest", "/api/collab/people"], ["guest", "/api/collab/messages?channel=General"]]) {
  const r = await call(who, "GET", path);
  check(`${who} can't read ${path}`, r.status === 403, r.text);
}
{
  const r = await call("guest", "POST", "/api/collab/messages", { channel: "General", body: "hi" });
  check("guest can't post", r.status === 403 && messages.length === 0, r.text);
}
let r = await call(null, "GET", "/api/collab/channels");
check("logged out: 401", r.status === 401, r.status);
r = await call(null, "POST", "/api/collab/messages", { channel: "General", body: "hi" });
check("logged out can't post: 401", r.status === 401 && messages.length === 0, r.status);

// ---------- 2. channels ----------
for (const who of ["admin", "head1"]) {
  r = await call(who, "GET", "/api/collab/channels");
  check(`${who} sees General + each active department`, r.status === 200 && JSON.stringify(r.data.channels) === JSON.stringify(["General", "Department 1", "Retriever Care"]), r.data);
}
for (const [who, want] of [["worker", ["General", "Retriever Care"]], ["worker2", ["General", "Department 1"]]]) {
  r = await call(who, "GET", "/api/collab/channels");
  check(`${who} sees General + only their own department`, r.status === 200 && JSON.stringify(r.data.channels) === JSON.stringify(want), r.data);
}
r = await call("head1", "POST", "/api/collab/messages", { channel: "General", body: "  Hello team  " });
check("a head posts to General (text trimmed)", r.status === 201 && r.data.message.body === "Hello team" && r.data.message.mine === true && r.data.message.from.name === "head1", r.data);
r = await call("admin", "POST", "/api/collab/messages", { channel: "General", body: "Welcome!\nSecond line" });
check("an admin replies, line breaks kept", r.status === 201 && r.data.message.body === "Welcome!\nSecond line", r.data);
r = await call("head2", "POST", "/api/collab/messages", { channel: "Retriever Care", body: "Care channel note" });
check("any collaborator may post in any department channel", r.status === 201, r.data);
r = await call("head2", "GET", "/api/collab/messages?channel=General");
check("General shows both messages, oldest first, with sender names", r.status === 200 && r.data.messages.length === 2 && r.data.messages[0].body === "Hello team" && r.data.messages[0].from.fullName === "Hal Head" && r.data.messages[1].from.name === "admin1", r.data);
check("'mine' is relative to the reader", r.data.messages.every((m) => m.mine === false), r.data);
r = await call("head1", "GET", "/api/collab/messages?channel=General");
check("the sender sees their own as mine", r.data.messages[0].mine === true && r.data.messages[1].mine === false, r.data);
r = await call("head1", "GET", "/api/collab/messages?channel=Retriever%20Care");
check("channels are separate", r.data.messages.length === 1 && r.data.messages[0].body === "Care channel note", r.data);
r = await call("head1", "GET", "/api/collab/messages?channel=General&after=1");
check("'after' returns only newer messages", r.status === 200 && r.data.messages.length === 1 && r.data.messages[0].id === 2, r.data);
r = await call("head1", "GET", "/api/collab/messages?channel=General&after=999");
check("'after' past the end is empty", r.status === 200 && r.data.messages.length === 0, r.data);

// workers: General and their own department only
r = await call("worker", "POST", "/api/collab/messages", { channel: "General", body: "Worker hello" });
check("a worker posts to General", r.status === 201, r.text);
r = await call("worker", "POST", "/api/collab/messages", { channel: "Retriever Care", body: "Worker in own department" });
check("a worker posts to their own department's channel", r.status === 201, r.text);
let nWorker = messages.length;
r = await call("worker", "POST", "/api/collab/messages", { channel: "Department 1", body: "Not my department" });
check("a worker can't post to another department's channel", r.status === 404 && messages.length === nWorker, r.text);
r = await call("worker", "GET", "/api/collab/messages?channel=Department%201");
check("a worker can't read another department's channel", r.status === 404, r.text);
r = await call("worker", "GET", "/api/collab/messages?channel=Retriever%20Care");
check("a worker reads their own department's channel", r.status === 200 && r.data.messages.some((m) => m.body === "Worker in own department"), r.data);
r = await call("admin", "GET", "/api/collab/messages?channel=General");
check("admins and heads see what workers post in General", r.data.messages.some((m) => m.body === "Worker hello" && m.from.name === "worker1"), r.data);

// ---------- 3. direct messages ----------
r = await call("head1", "POST", "/api/collab/messages", { to: "head2", body: "Private note for you" });
check("direct message sent", r.status === 201, r.data);
r = await call("head2", "POST", "/api/collab/messages", { to: "HEAD1", body: "Got it" });
check("reply (the username is matched ignoring case)", r.status === 201, r.data);
for (const [who, other] of [["head1", "head2"], ["head2", "head1"]]) {
  r = await call(who, "GET", `/api/collab/messages?with=${other}`);
  check(`${who} sees the whole conversation`, r.status === 200 && r.data.messages.map((m) => m.body).join("|") === "Private note for you|Got it", r.data);
}
r = await call("worker", "POST", "/api/collab/messages", { to: "head1", body: "Question from a worker" });
check("a worker messages a head", r.status === 201, r.text);
r = await call("worker", "POST", "/api/collab/messages", { to: "worker2", body: "Hi from another department" });
check("a worker messages a worker in another department", r.status === 201, r.text);
r = await call("worker2", "GET", "/api/collab/messages?with=worker1");
check("the other worker reads it", r.status === 200 && r.data.messages.length === 1 && r.data.messages[0].body === "Hi from another department", r.data);
r = await call("head2", "GET", "/api/collab/messages?with=worker1");
check("a head can't read a worker's direct messages with someone else", r.status === 200 && r.data.messages.length === 0, r.data);
r = await call("admin", "GET", "/api/collab/messages?with=head1");
check("a third person sees none of it (not even an admin)", r.status === 200 && r.data.messages.length === 0, r.data);
r = await call("admin", "GET", "/api/collab/messages?channel=General");
check("direct messages never appear in a channel", !r.text.includes("Private note"), r.text);
r = await call("head1", "GET", "/api/collab/messages?with=head2&after=" + r.data.messages.at(-1).id);
check("'after' works for direct messages too", r.status === 200 && Array.isArray(r.data.messages), r.data);

// ---------- 4. refused input, nothing stored ----------
const before = messages.length;
const refused = async (name, who, body, status) => {
  const x = await call(who, "POST", "/api/collab/messages", body);
  check(name, x.status === status && messages.length === before, `${x.status} ${x.text}`);
};
await refused("empty message", "head1", { channel: "General", body: "" }, 400);
await refused("blank message", "head1", { channel: "General", body: "   \n  " }, 400);
await refused("missing body", "head1", { channel: "General" }, 400);
await refused("too long (2001 characters)", "head1", { channel: "General", body: "x".repeat(2001) }, 400);
await refused("control characters", "head1", { channel: "General", body: "a\u0000b" }, 400);
await refused("no channel and no person", "head1", { body: "hi" }, 400);
await refused("both a channel and a person", "head1", { channel: "General", to: "head2", body: "hi" }, 400);
await refused("unknown channel", "head1", { channel: "Nope", body: "hi" }, 404);
await refused("unknown person", "head1", { to: "nobody", body: "hi" }, 404);
await refused("a guest can't be messaged", "head1", { to: "guest1", body: "hi" }, 404);
await refused("can't message yourself", "head1", { to: "head1", body: "hi" }, 400);
await refused("a non-text body", "head1", { channel: "General", body: { x: 1 } }, 400);
r = await call("head1", "POST", "/api/collab/messages", { channel: "General", body: "x".repeat(2000) });
check("exactly 2000 characters is fine", r.status === 201, r.text);
r = await call("head1", "GET", "/api/collab/messages");
check("reading with no channel or person is refused", r.status === 400, r.text);
r = await call("head1", "GET", "/api/collab/messages?channel=Nope");
check("reading an unknown channel is 404", r.status === 404, r.text);
r = await call("head1", "GET", "/api/collab/messages?with=guest1");
check("reading a conversation with a guest is 404", r.status === 404, r.text);
r = await call("head1", "GET", "/api/collab/messages?with=head1");
check("reading a conversation with yourself is 404", r.status === 404, r.text);

// ---------- 5. people ----------
r = await call("head1", "GET", "/api/collab/people");
check("people: the other collaborators (admins, heads, workers), not me, no guests", r.status === 200 && r.data.people.map((p) => p.name).join() === "admin1,head2,worker1,worker2", r.data);
check("people have only name, fullName, role, department", r.data.people.every((p) => JSON.stringify(Object.keys(p).sort()) === JSON.stringify(["department", "fullName", "name", "role"])), r.data);
check("no hashes or ids leak", !/hash|password|"id"/i.test(r.text), r.text);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
