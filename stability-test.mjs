
import { chromium } from "playwright";

const APP_URL = "http://localhost:5173";
const TOTAL_TESTS = 10;
const WAIT_TIME = 10000;
const RELOADS = 3;

let passed = 0;
let failed = 0;

console.log("==================================");
console.log(" APPLICATION STABILITY TEST");
console.log("==================================");

for (let i = 1; i <= TOTAL_TESTS; i++) {
    let browser;
    let crashed = false;
    let errors = [];

    try {
        browser = await chromium.launch({
            headless: true
        });

        const page = await browser.newPage();

        // Detect application crashes.
        page.on("crash", () => {
            crashed = true;
        });

        // Detect JavaScript errors.
        page.on("pageerror", error => {
            errors.push(error.message);
        });

        // Initial application launch.
        const response = await page.goto(APP_URL, {
            waitUntil: "domcontentloaded",
            timeout: 15000
        });

        if (!response || response.status() >= 400) {
            throw new Error("Application failed to load.");
        }

        // Keep application running for 10 seconds.
        await page.waitForTimeout(WAIT_TIME);

        if (crashed) {
            throw new Error("Application crashed.");
        }

        // Reload application three times.
        for (let j = 1; j <= RELOADS; j++) {
            await page.reload({
                waitUntil: "domcontentloaded",
                timeout: 15000
            });

            await page.waitForTimeout(2000);

            if (crashed) {
                throw new Error("Application crashed during reload.");
            }
        }

        // Check for JavaScript errors.
        if (errors.length > 0) {
            throw new Error(errors.join("; "));
        }

        passed++;

        console.log(`TEST ${i}: PASS - Application remained stable.`);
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

// Final results.
console.log("\n==================================");
console.log(" STABILITY TEST RESULTS");
console.log("==================================");

console.log(`Total tests: ${TOTAL_TESTS}`);
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed === 0) {
    console.log("RESULT: PASS - No crashes detected.");
} else {
    console.log("RESULT: FAIL - Stability problems detected.");
    process.exitCode = 1;
}
