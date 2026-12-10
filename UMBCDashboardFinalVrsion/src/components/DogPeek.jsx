// A small illustrated golden retriever peeking over an edge (the bottom of the picture lines up with the
// edge it sits on). Decorative only, so it is hidden from screen readers. `happy` adds a tongue.
export default function DogPeek({ className = "", happy = false }) {
  return (
    <svg
      className={className}
      viewBox="0 0 160 84"
      aria-hidden="true"
      focusable="false"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* floppy ears */}
      <ellipse cx="31" cy="46" rx="17" ry="31" fill="#c4842a" transform="rotate(18 31 46)" />
      <ellipse cx="129" cy="46" rx="17" ry="31" fill="#c4842a" transform="rotate(-18 129 46)" />
      {/* head */}
      <ellipse cx="80" cy="70" rx="47" ry="53" fill="#e3a949" />
      <ellipse cx="80" cy="38" rx="24" ry="14" fill="#f0c36d" opacity="0.65" />
      {/* muzzle and nose */}
      <ellipse cx="80" cy="80" rx="26" ry="21" fill="#f5dfab" />
      <ellipse cx="80" cy="63" rx="9.5" ry="6.5" fill="#2a1d12" />
      {happy && <path d="M73 72h14v4a7 7 0 0 1-14 0z" fill="#e8737f" />}
      {/* eyes and brows */}
      <circle cx="61" cy="50" r="5.2" fill="#2a1d12" />
      <circle cx="99" cy="50" r="5.2" fill="#2a1d12" />
      <circle cx="62.7" cy="48.3" r="1.7" fill="#fff" />
      <circle cx="100.7" cy="48.3" r="1.7" fill="#fff" />
      <path d="M53 41q8-5 16 0M91 41q8-5 16 0" fill="none" stroke="#b07520" strokeWidth="2.6" strokeLinecap="round" />
      {/* paws on the edge */}
      <ellipse cx="38" cy="79" rx="17" ry="9" fill="#f5dfab" />
      <ellipse cx="122" cy="79" rx="17" ry="9" fill="#f5dfab" />
      <path d="M33 74v6M39 73v7M45 74v6M117 74v6M123 73v7M129 74v6" stroke="#c4842a" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
