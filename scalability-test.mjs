
const APP_URL = "http://localhost:5173";
const USER_COUNTS = [10, 25, 50];

async function testUsers(userCount) {
    const start = Date.now();

    const requests = [];

    for (let i = 0; i < userCount; i++) {
        requests.push(
            fetch(APP_URL)
                .then(response => ({
                    success: response.ok,
                    status: response.status
                }))
                .catch(() => ({
                    success: false,
                    status: "ERROR"
                }))
        );
    }

    const results = await Promise.all(requests);
    const duration = Date.now() - start;

    const passed = results.filter(r => r.success).length;
    const failed = results.length - passed;

    console.log(`\nUsers: ${userCount}`);
    console.log(`Successful requests: ${passed}`);
    console.log(`Failed requests: ${failed}`);
    console.log(`Total time: ${duration} ms`);

    return failed === 0;
}

console.log("SCALABILITY TEST");
console.log("================");

let allPassed = true;

for (const count of USER_COUNTS) {
    const result = await testUsers(count);

    if (!result) allPassed = false;
}

console.log("\nRESULT:", allPassed ? "PASS" : "FAIL");
