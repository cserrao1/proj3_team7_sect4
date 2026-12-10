import { Link } from "react-router-dom";
import "./PublicPages.css";

const questions = [
  {
    q: "What kinds of files can I upload?",
    a: "CSV and Excel (.xlsx) files, up to 25 MB each. Both are read right in your browser. Older .xls workbooks, PDFs and JSON files can't be uploaded: save them as CSV or .xlsx first. You can also type a single record on the Documents page.",
  },
  {
    q: "What columns does my file need?",
    a: "For the charts, use these column names: Student Name, Student Code, Resource, Department and Date. Capitalization doesn't matter. If your file has no student columns, type one student's name and code (2 letters plus 4 numbers, e.g. AB1234) on the Documents page before you upload.",
  },
  {
    q: "How does the system tell students apart?",
    a: "By name plus a student code: 2 letters plus 4 numbers (e.g. AB1234). The first time a name and code pair shows up, that student is saved. After that, the same pair is recognized and never saved twice. Capital letters and extra spaces in a name are ignored when matching.",
  },
  {
    q: "Why do some rows show a \"check\" tag or get skipped?",
    a: "A row is skipped when its student name is blank or its code isn't 2 letters plus 4 numbers (e.g. AB1234). Keep the code column formatted as text so Excel doesn't change codes like AB0123. The warning on the document shows an example row.",
  },
  {
    q: "What does \"Other (not on the list)\" mean?",
    a: "The system tracks a fixed list of departments (Department 1, Department 2, Retriever Care and Retriever Essentials) and resources (Resource 1 to 6, Pantry visit, Grocery bag, Fresh produce, Care coordination meeting, Wellbeing check-in and Early intervention referral). A name in your file that isn't on those lists is grouped as Other so a typo doesn't disappear, and it counts as $0 on the Finances page.",
  },
  {
    q: "How is spending worked out?",
    a: "Each resource has a demo value per use, from $5 to $50. Every time a department uses a resource, that department is charged the value. The Finances page adds those charges up by department, by resource and over time.",
  },
  {
    q: "Where do the GPAs come from?",
    a: "They are random sample values. Each new student gets one GPA between 2.00 and 4.00 the first time they are saved, and it never changes after that. They are not real grades, so the Student Success comparisons show chance, not a real effect.",
  },
  {
    q: "Can people on the team message each other?",
    a: "Yes. Admins, department heads and department workers have a Collaboration page with a General channel, department channels, and direct messages between two people. Admins and heads see every department's channel; a worker sees General and their own department's. Guests don't have the page.",
  },
  {
    q: "What can each role do?",
    a: "There are four roles. Admins can do everything, including managing accounts. Department heads can do everything except manage accounts. Department workers can upload documents and records and see their own department's pages and budget, with student names and codes hidden. Guests aren't part of the organization, so they only see a preview made of sample data. When you sign up you pick Guest, Department worker or Department head; a Department head request starts as a worker account until an admin approves it on the Users page. The very first account becomes the admin.",
  },
  {
    q: "How do I change someone's role or remove their account?",
    a: "Only admins can. Open the Users page from the dashboard sidebar to change a person's role or department, approve or decline a Department head request, or remove an account. Admins don't belong to a department, and the last admin can't be demoted or removed. Every change is listed on the Activity page.",
  },
];

export default function FAQ() {
  return (
    <main className="pg">
      <header className="pg-head">
        <div className="pg-wrap">
          <h1>Frequently asked questions</h1>
          <p>Answers about uploading files, roles, and how the numbers are worked out.</p>
        </div>
      </header>

      <div className="pg-wrap pg-split pg-body">
        <aside className="pg-aside">
          <h2>Didn't find your answer?</h2>
          <p>Send us a note and we'll point you in the right direction.</p>
          <Link to="/contact" className="pg-btn">Contact us</Link>
        </aside>

        <div className="pg-faq">
          {questions.map(({ q, a }) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </div>
    </main>
  );
}
