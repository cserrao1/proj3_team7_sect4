// Tung Tung Tung Sahur: a wooden log with a face, holding a bat, peeking over an edge (the bottom of the
// picture lines up with the edge it sits on) and shouting his name. Decorative only, so it is hidden from
// screen readers.
export default function TungPeek({ className = "" }) {
  return (
    <div className={`lp-tung ${className}`} aria-hidden="true">
      <svg viewBox="0 0 160 110" focusable="false" xmlns="http://www.w3.org/2000/svg">
        {/* bat, raised in the right hand */}
        <g transform="rotate(18 125 72)">
          <path d="M121 74 L129 74 L136 24 Q138 6 124 4 Q110 6 114 24 Z" fill="#e0b56b" stroke="#a9742f" strokeWidth="1.5" />
          <path d="M119 34h12M118 44h11" stroke="#c4903f" strokeWidth="1.6" strokeLinecap="round" />
        </g>
        {/* arms */}
        <path d="M108 64 L125 72" stroke="#8a5224" strokeWidth="6" strokeLinecap="round" />
        <path d="M52 66 L34 82" stroke="#8a5224" strokeWidth="6" strokeLinecap="round" />
        <circle cx="125" cy="72" r="5" fill="#8a5224" />
        <circle cx="34" cy="82" r="5" fill="#8a5224" />
        {/* the log */}
        <rect x="50" y="14" width="60" height="110" rx="14" fill="#b87333" />
        <ellipse cx="80" cy="17" rx="30" ry="9" fill="#d9a35a" />
        <ellipse cx="80" cy="17" rx="19" ry="5" fill="none" stroke="#b87333" strokeWidth="1.6" />
        <ellipse cx="80" cy="17" rx="8" ry="2.2" fill="none" stroke="#b87333" strokeWidth="1.4" />
        <path d="M60 30v84M99 30v84M108 36v78" stroke="#8a5224" strokeWidth="2" strokeLinecap="round" opacity="0.55" />
        {/* face */}
        <circle cx="68" cy="48" r="10" fill="#fff" stroke="#2a1d12" strokeWidth="1.8" />
        <circle cx="92" cy="48" r="10" fill="#fff" stroke="#2a1d12" strokeWidth="1.8" />
        <circle cx="71" cy="49" r="4.2" fill="#2a1d12" />
        <circle cx="95" cy="49" r="4.2" fill="#2a1d12" />
        <path d="M58 35l16 5M102 35l-16 5" stroke="#2a1d12" strokeWidth="2.6" strokeLinecap="round" />
        <ellipse cx="80" cy="62" rx="4.5" ry="3.2" fill="#8a5224" />
        <path d="M67 72 Q80 94 93 72 Z" fill="#3b1d12" stroke="#2a1d12" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M72 74h6M82 74h6" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
      <span className="lp-tung__bubble">tung tung tung sahur!</span>
    </div>
  );
}
