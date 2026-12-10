import { useState } from "react";
import "./PublicPages.css";

const HELP = [
  ["Need a different role?", "Ask an admin. They can change roles from the Users page."],
  ["A file won't upload or shows a warning?", "Check the FAQ first. Most problems are a missing column or a code that isn't 2 letters plus 4 numbers (e.g. AB1234)."],
  ["Something looks wrong in a chart?", "Tell us which page it was on and which file you uploaded."],
];

export default function Contact() {
  const [sent, setSent] = useState(false);

  function handleSubmit(e) {
    e.preventDefault();
    setSent(true);
  }

  return (
    <main className="pg">
      <header className="pg-head">
        <div className="pg-wrap">
          <h1>Contact us</h1>
          <p>Questions about your data, an account or a role? Send a note.</p>
        </div>
      </header>

      <div className="pg-wrap pg-split pg-body">
        <aside className="pg-aside">
          <h2>Before you write</h2>
          <ul className="pg-help">
            {HELP.map(([title, text]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </aside>

        {sent ? (
          <div className="pg-panel pg-thanks" role="status">
            <h2>Message received</h2>
            <p>This demo doesn't send email yet, so nobody will see it. Nothing was delivered.</p>
            <button type="button" className="pg-btn" onClick={() => setSent(false)}>Write another message</button>
          </div>
        ) : (
          <form className="pg-panel pg-form" onSubmit={handleSubmit}>
            <label>
              Name
              <input name="name" type="text" autoComplete="name" placeholder="Jane Doe" required />
            </label>
            <label>
              Email
              <input name="email" type="email" autoComplete="email" placeholder="jane@umbc.edu" required />
            </label>
            <label>
              Message
              <textarea name="message" placeholder="What can we help with?" required />
            </label>
            <button type="submit" className="pg-btn">Send message</button>
          </form>
        )}
      </div>
    </main>
  );
}
