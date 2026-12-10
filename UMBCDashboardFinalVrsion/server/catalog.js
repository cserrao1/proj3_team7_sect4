// STARTING lists of departments and resources. They are copied into the database ONCE, the first
// time the server starts on an empty database (see server/seed.js). After that, admins add,
// rename, deactivate and price departments and resources on the Catalog page (Admin -> Catalog),
// and editing the lists below has no effect on that database.
//
// Each resource has a cost per use in dollars: every time a department uses a resource, that department
// is charged the resource's cost. The Finances page adds these up. A cost changed on the Catalog page
// also changes the totals for past use.

export const DEPARTMENTS = ["Department 1", "Department 2", "Retriever Care", "Retriever Essentials"];

// true while the database holds placeholder sample data: the Dashboard, Reports and department pages
// then show a "Sample data - not real results" banner. Set it to false (and restart the server) once
// the data is real.
// Turn GUEST_VIEW (below) off before real student data is loaded.
export const SAMPLE_DATA = false; // on: the Retriever data and resource values are demo data

// true = anyone can open the read-only guest page ("Continue as guest" on Log in / Create Account)
// without an account. It only shows totals: uses by month, by resource and by department. No names,
// codes, documents or money. false = the button is hidden and GET /api/public/summary answers 404.
export const GUEST_VIEW = false; // off: guests are an account role that only sees made-up sample data

// How many students each department could reach (for example, everyone eligible for its services).
// Reports divides a department's distinct students by this number to show its reach. Leave a value
// null until you have a real number: the page then asks for one instead of showing a percentage.
// Never guess these.
export const POPULATIONS = {
  "Department 1": null,
  "Department 2": null,
  "Retriever Care": null,
  "Retriever Essentials": null,
};

// Resource 1 to 6 stay because Department 1, Department 2 and the sample uploads use them. Admins can
// rename them on the Catalog page (old uploads keep counting under the new name).
// All values below are demo starting values: admins set the real costs per use on the Catalog page.
export const RESOURCES = [
  { name: "Resource 1", value: 5 },
  { name: "Resource 2", value: 6 },
  { name: "Resource 3", value: 7 },
  { name: "Resource 4", value: 8 },
  { name: "Resource 5", value: 9 },
  { name: "Resource 6", value: 10 },
  // Retriever Essentials (food security). DEMO values: replace with real costs per use, or hide the money figures.
  { name: "Pantry visit", value: 10 },
  { name: "Grocery bag", value: 15 },
  { name: "Fresh produce", value: 8 },
  // Retriever Care (wellbeing and early intervention). DEMO values: replace with real costs per use, or hide the money figures.
  { name: "Care coordination meeting", value: 40 },
  { name: "Wellbeing check-in", value: 25 },
  { name: "Early intervention referral", value: 50 },
];
