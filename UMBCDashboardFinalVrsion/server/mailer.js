// Sends transactional emails through Gmail SMTP using Node's built-in TLS socket.
import tls from "node:tls";

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function smtpCommand(socket, cmd, expectedCode) {
  return new Promise((resolve, reject) => {
    if (socket.destroyed) return reject(new Error("The mail server closed the connection."));
    let buffer = "";
    const done = () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };
    const onData = (chunk) => {
      buffer += chunk.toString("utf8");
      if (!buffer.endsWith("\n")) return;
      const lines = buffer.split(/\r?\n/).filter(Boolean);
      const last = lines.at(-1);
      if (last && /^\d{3} /.test(last)) {
        done();
        const code = Number(last.slice(0, 3));
        if (expectedCode && code !== expectedCode) {
          return reject(new Error(`SMTP ${code}: ${last}`));
        }
        resolve(buffer);
      }
    };
    const onError = (err) => {
      done();
      reject(err);
    };
    const onClose = () => onError(new Error("The mail server closed the connection."));
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
    if (cmd !== null) socket.write(cmd + "\r\n");
  });
}

function dotStuff(body) {
  return body
    .split(/\r?\n/)
    .map((line) => (line.startsWith(".") ? "." + line : line))
    .join("\r\n");
}

export async function sendMail({ user, appPassword, to, subject, text, html }) {
  const sender = String(user || "").trim();
  const recipient = String(to || "").trim();
  const pass = String(appPassword || "").replace(/\s+/g, "");

  if (!sender || !pass || sender === "your-address@gmail.com" || pass === "xxxx-xxxx-xxxx-xxxx") {
    throw new Error("Gmail credentials are not configured (set GMAIL_USER and GMAIL_APP_PASSWORD in .env).");
  }

  const boundary = `----=_Part_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const socket = tls.connect({ host: "smtp.gmail.com", port: 465, servername: "smtp.gmail.com" });
  // An unhandled socket error would stop the whole server; whichever step is waiting reports it instead.
  socket.on("error", () => {});
  // Without a limit, a blocked port or a silent server would leave the sign-up spinning forever.
  socket.setTimeout(15000, () => socket.destroy(new Error("Timed out talking to smtp.gmail.com.")));
  await new Promise((resolve, reject) => {
    socket.once("secureConnect", resolve);
    socket.once("error", reject);
  });

  try {
    await smtpCommand(socket, null, 220);
    await smtpCommand(socket, "EHLO localhost", 250);
    await smtpCommand(socket, "AUTH LOGIN", 334);
    await smtpCommand(socket, Buffer.from(sender).toString("base64"), 334);
    await smtpCommand(socket, Buffer.from(pass).toString("base64"), 235);
    await smtpCommand(socket, `MAIL FROM:<${sender}>`, 250);
    await smtpCommand(socket, `RCPT TO:<${recipient}>`, 250);
    await smtpCommand(socket, "DATA", 354);

    const rawBody = [
      `From: "UMBC Report Dashboard" <${sender}>`,
      `To: <${recipient}>`,
      `Subject: ${subject}`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      text,
      "",
      `--${boundary}`,
      "Content-Type: text/html; charset=utf-8",
      "",
      html,
      "",
      `--${boundary}--`,
    ].join("\r\n");

    await smtpCommand(socket, dotStuff(rawBody) + "\r\n.", 250);
    await smtpCommand(socket, "QUIT", 221).catch(() => {});
  } finally {
    socket.end();
  }
}

export async function sendVerificationEmail({ gmailUser, gmailAppPassword, appUrl, to, username, token }) {
  const verifyUrl = `${appUrl.replace(/\/$/, "")}/verify-email?token=${encodeURIComponent(token)}`;
  // Anyone can type any address at sign-up, so only a plain username is repeated in the email
  // (not text that a mail app could turn into a link).
  const name = /^[A-Za-z0-9_-]+$/.test(username) ? username : "there";
  const safeName = escapeHtml(name);

  await sendMail({
    user: gmailUser,
    appPassword: gmailAppPassword,
    to,
    subject: "Confirm your UMBC Report Dashboard email",
    text: [
      `Hi ${name},`,
      "",
      "Please confirm your email address to activate your Dashboard account:",
      verifyUrl,
      "",
      "This link expires in 24 hours. If you did not create this account, you can ignore this email.",
    ].join("\n"),
    html: `
      <div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#111;">
        <h2 style="margin-top:0;">Confirm your email address</h2>
        <p>Hi <strong>${safeName}</strong>,</p>
        <p>Click the button below to verify your email and activate your Dashboard account:</p>
        <p style="margin:28px 0;">
          <a href="${verifyUrl}" style="background:#111;color:#fdb515;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:600;display:inline-block;">
            Verify Email Address
          </a>
        </p>
        <p style="font-size:13px;color:#555;">Or copy and paste this link into your browser:<br><a href="${verifyUrl}">${verifyUrl}</a></p>
        <p style="font-size:12px;color:#777;">This link expires in 24 hours. If you did not create this account, ignore this email and don't click the button.</p>
      </div>
    `,
  });
}
