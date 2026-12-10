import { chromium, firefox } from "playwright";

const APP_URL = "http://localhost:5173";

const browsers = [
    { name: "Chromium", engine: chromium },
    { name: "Firefox", engine: firefox }
];

const sizes = [
    { name: "Desktop", width: 1920, height: 1080 },
    { name: "Tablet", width: 768, height: 1024 },
    { name: "Mobile", width: 390, height: 844 }
];

let passed = 0;
let failed = 0;

console.log("==================================");
console.log(" APPLICATION COMPATIBILITY TEST");
console.log("==================================");

for (const browserType of browsers) {
    for (const size of sizes) {
        let browser;

        try {
            browser = await browserType.engine.launch({
                headless: true
            });

            const page = await browser.newPage({
                viewport: {
                    width: size.width,
                    height: size.height
                }
            });

            const errors = [];

            page.on("pageerror", error => {
                errors.push(error.message);
            });

            const response = await page.goto(APP_URL, {
                waitUntil: "networkidle",
                timeout: 30000
            });

            if (!response || !response.ok()) {
                throw new Error("Application failed to load.");
            }

            // Allow React to finish rendering.
            await page.waitForTimeout(2000);

            // Check page content.
            const content = await page.locator("body").evaluate(element => ({
                text: element.innerText.trim(),
                children: element.children.length,
                height: element.scrollHeight
            }));

            if (content.children === 0 || content.height === 0) {
                throw new Error("Application rendered an empty page.");
            }

            if (errors.length > 0) {
                throw new Error(errors.join("; "));
            }

            // Check horizontal overflow.
            const overflow = await page.evaluate(() => {
                return document.documentElement.scrollWidth >
                    document.documentElement.clientWidth;
            });

            passed++;

            console.log(
                `PASS: ${browserType.name} - ${size.name}`
            );

            if (overflow) {
                console.log(
                    `WARNING: Horizontal overflow at ${size.name}.`
                );
            }

        } catch (error) {
            failed++;

            console.log(
                `FAIL: ${browserType.name} - ${size.name}: ${error.message}`
            );

        } finally {
            if (browser) {
                await browser.close();
            }
        }
    }
}

console.log("\n==================================");
console.log(" COMPATIBILITY TEST RESULTS");
console.log("==================================");

console.log(`Total tests: ${passed + failed}`);
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed === 0) {
    console.log("RESULT: PASS - All compatibility tests passed.");
} else {
    console.log("RESULT: FAIL - Some compatibility tests failed.");
    process.exitCode = 1;
}
