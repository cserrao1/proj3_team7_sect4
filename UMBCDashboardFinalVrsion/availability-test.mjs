
import { chromium } from "playwright";

const APP_URL = process.env.APP_URL || "http://localhost:5173";
const TOTAL_TESTS = 10;

let passed = 0;
let failed = 0;

console.log("==================================");
console.log(" APPLICATION AVAILABILITY TEST");
console.log("==================================");
console.log(`URL: ${APP_URL}`);
console.log(`Launch attempts: ${TOTAL_TESTS}\n`);

for (let i = 1; i <= TOTAL_TESTS; i++) {
    let browser;

    try {
        // Start a new browser for every test.
        browser = await chromium.launch({ headless: true });

        const page = await browser.newPage();

        let crashed = false;
        const errors = [];

        // Detect application JavaScript errors.
        page.on("pageerror", error => {
            errors.push(error.message);
        });

        // Detect page crashes.
        page.on("crash", () => {
            crashed = true;
        });

        // Launch the application.
        const response = await page.goto(APP_URL, {
            waitUntil: "domcontentloaded",
            timeout: 15000
        });

        await page.waitForTimeout(1000);

        const bodyText = await page.locator("body").innerText();

        // Check that the application actually loaded.
        if (!response || response.status() >= 400) {
            throw new Error("Application returned an HTTP error.");
        }

        if (bodyText.trim().length === 0) {
            throw new Error("Application page is empty.");
        }

        if (crashed) {
            throw new Error("Application page crashed.");
        }

        if (errors.length > 0) {
            throw new Error(errors.join("; "));
        }

        passed++;

        console.log(`TEST ${i}: PASS - Application launched successfully.`);
    }
    catch (error) {
        failed++;

        console.log(`TEST ${i}: FAIL - ${error.message}`);
    }
    finally {
        if (browser) {
            await browser.close();
        }
    }
}

// Final report.
console.log("\n==================================");
console.log(" TEST RESULTS");
console.log("==================================");
console.log(`Total tests: ${TOTAL_TESTS}`);
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed === 0) {
    console.log("RESULT: PASS - All launch tests succeeded.");
} else {
    console.log("RESULT: FAIL - Some launch tests failed.");
    process.exitCode = 1;
}
