import { Link } from "react-router-dom";
import { useAuth } from "../AuthContext";
import DogPeek from "../components/DogPeek";
import TungPeek from "../components/TungPeek";
import "./Landing.css";

// Illustrative numbers for the preview window (not real data).
const SAMPLE = [
  { name: "Resource 6", uses: 9 },
  { name: "Resource 1", uses: 7 },
  { name: "Resource 4", uses: 6 },
  { name: "Resource 3", uses: 4 },
  { name: "Resource 2", uses: 3 },
  { name: "Resource 5", uses: 2 },
];
const MAX = Math.max(...SAMPLE.map((s) => s.uses));

const STEPS = [
  {
    title: "Upload a file",
    text: "Drop in a CSV or Excel (.xlsx) file with a student name, student code, resource, department and date.",
  },
  {
    title: "It gets read and matched",
    text: "Each new student is saved once by name and code, and every row is tied to its resource and department.",
  },
  {
    title: "Open the charts",
    text: "The dashboard, department pages, finances and student success pages update as soon as the file is in.",
  },
];

const VIEWS = [
  ["Dashboard", "Running totals of resource use over time, and how use splits across resources and departments."],
  ["Departments", "One page for each department: what it used, what that cost, and which students used it."],
  ["Finances", "Every resource has a dollar value, so you can see how much each department has used."],
  ["Students", "Every unique student, the documents they appear in, and their GPA."],
  ["Student success", "Average GPA by department and by resource, so you can compare who is doing well."],
];

const ROLES = [
  { name: "Admin", view: true, upload: true, edit: true, users: true },
  { name: "Department head (an admin approves the request)", view: true, upload: true, edit: true, users: false },
  { name: "Department worker", view: "Their own department, names hidden (no budgets)", upload: true, edit: false, users: false },
  { name: "Guest (outside the organization)", view: "Sample data only", upload: false, edit: false, users: false },
];
const yes = (v) => (typeof v === "string" ? v : v ? "Yes" : <span className="lp-no">No</span>);

export default function Homepage() {
  const { user } = useAuth();

  return (
    <main className="lp">
      <section className="lp-hero">
        <div className="lp-hero__inner">
          <div className="lp-hero__copy">
            <h1>See which resources students use, and what they cost.</h1>
            <p className="lp-hero__lead">
              UMBC REPORT turns the files your departments already keep into charts for resource use, spending and
              student success.
            </p>
            <div className="lp-actions">
              {user ? (
                <Link to="/dashboard" className="lp-btn lp-btn--gold">Open the dashboard</Link>
              ) : (
                <>
                  <Link to="/signup" className="lp-btn lp-btn--gold">Create an account</Link>
                  <Link to="/login" className="lp-btn lp-btn--ghost">Log in</Link>
                </>
              )}
            </div>
          </div>

          <div className="lp-previewwrap">
            <DogPeek className="lp-dog lp-dog--hero" />
          <figure className="lp-preview" aria-label="Example chart of how often each resource was used">
            <figcaption className="lp-preview__head">
              <span>Resource use</span>
              <span className="lp-preview__tag">Sample data</span>
            </figcaption>
            <ul className="lp-bars">
              {SAMPLE.map((s, i) => (
                <li key={s.name} style={{ "--i": i }}>
                  <span className="lp-bars__label">{s.name}</span>
                  <span className="lp-bars__track">
                    <span className="lp-bars__fill" style={{ width: `${(s.uses / MAX) * 100}%` }} />
                  </span>
                  <span className="lp-bars__value">{s.uses}</span>
                </li>
              ))}
            </ul>
            <dl className="lp-preview__stats">
              <div><dt>Spent</dt><dd>$412</dd></div>
              <div><dt>Students</dt><dd>52</dd></div>
              <div><dt>Average GPA</dt><dd>3.09</dd></div>
            </dl>
          </figure>
          </div>
        </div>
      </section>

      <section className="lp-section" aria-labelledby="how">
        <div className="lp-wrap">
        <h2 id="how">From file to chart in three steps</h2>
        <ol className="lp-steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="lp-steps__n" aria-hidden="true">{i + 1}</span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
        </div>
      </section>

      <section className="lp-section lp-section--mist" aria-labelledby="views">
        <div className="lp-wrap lp-split">
          <h2 id="views">What you can look at</h2>
          <ul className="lp-views">
            {VIEWS.map(([name, text]) => (
              <li key={name}>
                <h3>{name}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="lp-section" aria-labelledby="roles">
        <div className="lp-wrap lp-split">
          <div>
            <h2 id="roles">Everyone sees the numbers they should. Not everyone can change them.</h2>
            <p className="lp-roles__note">
              Each account has one role. Admins manage accounts from the Users page, where they can change a role or remove
              someone. Department workers see their own department with student names hidden, and guests only see sample data.
            </p>
          </div>
          <div className="lp-table-wrap">
            <table className="lp-table">
              <thead>
                <tr>
                  <th scope="col">Role</th>
                  <th scope="col">View</th>
                  <th scope="col">Upload</th>
                  <th scope="col">Edit and delete</th>
                  <th scope="col">Manage users</th>
                </tr>
              </thead>
              <tbody>
                {ROLES.map((r) => (
                  <tr key={r.name}>
                    <th scope="row">{r.name}</th>
                    <td>{yes(r.view)}</td>
                    <td>{yes(r.upload)}</td>
                    <td>{yes(r.edit)}</td>
                    <td>{yes(r.users)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="lp-cta">
        <TungPeek />
        <DogPeek className="lp-dog lp-dog--cta" happy />
        <div className="lp-wrap lp-cta__inner">
          <h2>Bring in your first file.</h2>
          <Link to={user ? "/dashboard" : "/signup"} className="lp-btn lp-btn--gold">
            {user ? "Open the dashboard" : "Create an account"}
          </Link>
        </div>
      </section>
    </main>
  );
}
