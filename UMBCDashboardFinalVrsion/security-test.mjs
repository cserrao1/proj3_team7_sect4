
import { chromium } from "playwright";

const APP_URL = "http://localhost:5173";

// The app has one protected page: /dashboard (Documents, Reports and the rest are sections inside it,
// not separate addresses).
const PROTECTED_PAGES = [
    "/dashboard"
];

let passed = 0;
let failed = 0;

function check(name, success, details = "") {
    if (success) {
        passed++;
        console.log(`PASS: ${name}`);
    } else {
        failed++;
        console.log(`FAIL: ${name} ${details}`);
    }
}

async function main() {
    const browser = await chromium.launch({
        headless: true
    });

    try {
        const context = await browser.newContext();
        const page = await context.newPage();

        console.log("==================================");
        console.log(" APPLICATION SECURITY TEST");
        console.log("==================================");

        // TEST 1: Application availability.
        const response = await page.goto(APP_URL);

        check(
            "Application responds successfully",
            response !== null && response.ok()
        );

        // TEST 2: Unauthorized access.
        for (const route of PROTECTED_PAGES) {
            await context.clearCookies();

            await page.goto(APP_URL);

            await page.evaluate(() => {
                localStorage.clear();
                sessionStorage.clear();
            });

            await page.goto(APP_URL + route, {
                waitUntil: "networkidle"
            });

            await page.waitForTimeout(1000);

            const currentPath = new URL(page.url()).pathname;

            const passwordField =
                await page.locator('input[type="password"]').count();

            const redirected =
                /login|signin|sign-in/i.test(currentPath);

            const protectedContent =
                await page.locator("body").innerText();

            const loginVisible =
                passwordField > 0 ||
                /log in|sign in|login/i.test(protectedContent);

            check(
                `Unauthorized access: ${route}`,
                redirected || loginVisible,
                "- No login protection detected"
            );
        }

        // TEST 3: Check for obvious exposed secrets.
        await page.goto(APP_URL);

        const html = await page.content();

        const patterns = [
            /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
            /sk_live_[a-zA-Z0-9]+/,
            /AKIA[0-9A-Z]{16}/
        ];

        const exposed = patterns.some(pattern =>
            pattern.test(html)
        );

        check(
            "No obvious exposed secrets in HTML",
            !exposed
        );

        // TEST 4: Inspect HTTP security headers.
        const headers = await page.evaluate(async () => {
            const response = await fetch("/");

            return {
                csp: response.headers.get(
                    "content-security-policy"
                ),
                frame: response.headers.get(
                    "x-frame-options"
                ),
                nosniff: response.headers.get(
                    "x-content-type-options"
                )
            };
        });

        console.log("\nSECURITY HEADERS");

        console.log(
            "Content-Security-Policy:",
            headers.csp ? "PRESENT" : "MISSING"
        );

        console.log(
            "X-Frame-Options:",
            headers.frame ? "PRESENT" : "MISSING"
        );

        console.log(
            "X-Content-Type-Options:",
            headers.nosniff ? "PRESENT" : "MISSING"
        );

    } finally {
        await browser.close();
    }

    // FINAL REPORT.
    console.log("\n==================================");
    console.log(" SECURITY TEST RESULTS");
    console.log("==================================");

    console.log(`Total tests: ${passed + failed}`);
    console.log(`Passed: ${passed}`);
    console.log(`Failed: ${failed}`);

    console.log(
        `RESULT: ${failed === 0 ? "PASS" : "FAIL"}`
    );

    if (failed > 0) {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error("TEST ERROR:", error.message);
    process.exitCode = 1;
});
