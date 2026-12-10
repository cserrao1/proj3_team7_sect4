// Sends one real email with the Gmail settings in .env, to check they work before anyone signs up:
//     npm run test-email -- you@example.com
// The app password is never printed.
import { fileURLToPath } from "node:url";
import { sendMail } from "../server/mailer.js";
import { onlyThisComputer, publicAddress } from "../server/public-url.js";

const to = (process.argv[2] || "").trim();
if (!/^[^\s<>,@]+@[^\s<>,@]+\.[^\s<>,@]+$/.test(to)) {
  console.error("Usage: npm run test-email -- you@example.com");
  process.exit(1);
}

try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch {
  console.error("No .env file found in the project folder. Copy .env.example to .env and fill in the Gmail lines.");
  process.exit(1);
}
const user = (process.env.GMAIL_USER || "").trim();
const appPassword = (process.env.GMAIL_APP_PASSWORD || "").trim();
if (!user || !appPassword) {
  console.error("Fill in both GMAIL_USER and GMAIL_APP_PASSWORD in .env first.");
  process.exit(1);
}

const appUrl = await publicAddress(process.env.APP_URL);
console.log(`Sending from ${user} to ${to} ...`);
console.log(`Links will open: ${appUrl}`);
try {
  await sendMail({
    user,
    appPassword,
    to,
    subject: "Test email from your dashboard",
    text: `Your Gmail settings work.\n\nOpen this on your phone to check that the link works: ${appUrl}`,
    html: `<p>Your Gmail settings work.</p><p><a href="${appUrl}">Open the dashboard</a> to check that the link works.</p>`,
  });
  console.log("Sent. Check the inbox, and the spam folder too.");
  if (onlyThisComputer(appUrl)) {
    console.log("Note: no tunnel was found, so links only open on this computer. Start your tunnel, then run this again.");
  }
} catch (err) {
  console.error(`Not sent: ${err.message}`);
  if (/SMTP 53[45]/.test(err.message)) {
    console.error("Gmail refused the sign-in. Use an app password (not your normal password) for the same account as GMAIL_USER.");
  } else if (/Timed out|ETIMEDOUT|ECONNREFUSED|ENETUNREACH|ENOTFOUND|EAI_AGAIN/.test(`${err.code || ""} ${err.message}`)) {
    console.error("Couldn't reach smtp.gmail.com on port 465. Check your internet; some networks block that port.");
  }
  process.exitCode = 1;
}
