# Dashboard project

React + Vite front end, a small Node API, and MySQL (or MariaDB) for the data.

## One-time setup

1. **Install a database** (MariaDB is a drop-in for MySQL):
   `sudo apt install mariadb-server && sudo systemctl enable --now mariadb`
2. **Create the database and user:**
   ```
   sudo mysql -e "CREATE DATABASE dashboard CHARACTER SET utf8mb4;
                  CREATE USER 'dashboard'@'localhost' IDENTIFIED BY 'choose-a-password';
                  GRANT ALL PRIVILEGES ON dashboard.* TO 'dashboard'@'localhost';"
   ```
3. **Install the project:** `npm install`  
   (The included `.npmrc` lets npm 12 download the Excel library from sheetjs.com. If you see `EALLOWREMOTE`, that file is missing.)
4. **Settings:** `cp .env.example .env`, then put the same password in `DB_PASSWORD`.

## Every time

Two terminals, both in this folder:

```
npm run server     # the API (creates the tables on first start)
npm run dev        # the website, usually http://localhost:5173
```

**Make someone an admin:** `npm run make-admin -- <username>` sets that account's role to admin and clears its department.
It reads the database settings from `.env` (without printing them), shows the account, and only changes it after you type `yes`.

**Reset a password:** `npm run reset-password -- <username>` (in a terminal) shows the username and role, asks you to type `yes`, then asks for the new password twice without showing it.
It saves it with the same hashing the login uses and logs that person out of every session; no password or hash is ever printed.

## Email confirmation (optional)

New accounts can be required to confirm their email before they can log in.

1. Pick a Gmail account to send from. Turn on 2-Step Verification for it, then create an app password at
   https://myaccount.google.com/apppasswords (16 letters).
2. In `.env`, set `GMAIL_USER` and `GMAIL_APP_PASSWORD`. Leave `APP_URL` blank unless you have a fixed address.
3. Check it with a real email: `npm run test-email -- you@example.com`
4. Restart `npm run server`. It prints `Email confirmation: ON`.

With a Cloudflare tunnel, run these in separate terminals:

```
npm run server
npm run build && npm run preview
cloudflared tunnel --url http://localhost:4173
```

The tunnel's address is found automatically each time an email is sent. Tunnel to `preview`, not `dev`:
`vite.config.js` only allows tunnel addresses there.

How it behaves:

- Sign-up asks for an email and sends a link that works for 24 hours. The person opens it, presses
  **Confirm my email**, then logs in. Any address can receive it, not only Gmail.
- Logging in before confirming offers **Send a new link** (at most one a minute), where a mistyped address
  can be corrected.
- If an email never arrives, an admin can press **Confirm** next to the account on the Users page.
- One account per email address. A sign-up not confirmed in 24 hours frees its username and email.
- Accounts that already existed, and the very first (admin) account, don't need to confirm.
- It proves the person can read that mailbox, not that they belong to your organization.
- `tunnel-check.mjs` makes test accounts with no mailbox, so turn this off while running it.

## Where things are

- `server/`  the API: `app.js` (rules and permissions), `repo.js` (all SQL), `format.js` (turns text into numbers/dates for charts), `schema.sql` (the tables)
- `src/pages/`  the pages (home, FAQ, contact, login, sign-up, dashboard)
- `src/components/`  navigation, dashboard home, Documents screen, document viewer, chart + chart controls, users panel
- `src/lib/`  file reading (CSV and Excel .xlsx), the chart engine (7 chart types), API helper
- `.env.example`  every setting, with comments

## How the dashboard works

The dashboard has no built-in numbers. Its totals, "documents by type" donut and recent uploads are
read from the database. To add a chart to it: open a document, choose the **Chart** tab, pick a chart
type and columns, and press **Pin to dashboard**. Pinned charts re-read the data every time, so editing
a number in the document changes the dashboard.
