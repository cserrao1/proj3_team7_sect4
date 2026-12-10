// Shown instead of a page the person's role isn't allowed to open (Budgeting and Finances for workers).
// The sidebar link stays so people can see the page exists; opening it explains who to ask.
export default function AccessDenied({ page, onGoCollaboration }) {
  return (
    <div className="card denied" role="alert">
      <div className="denied__icon" aria-hidden="true">🔒</div>
      <h2>Access not allowed</h2>
      <p>
        You don't have access to {page ? `the ${page} page` : "this page"}. If you have questions, please contact your
        superior (a department head or an admin).
      </p>
      {onGoCollaboration && (
        <button className="btn-accent" onClick={onGoCollaboration}>Go to Collaboration</button>
      )}
    </div>
  );
}
