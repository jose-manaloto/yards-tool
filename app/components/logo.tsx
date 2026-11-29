/**
 * Yards mark: three ascending bars with a measure line across them.
 *
 * The bars read as a distribution and the line as the guide it is measured
 * against — the same two ideas the product is built on. currentColor
 * throughout, so it inherits whatever it sits on.
 */
export function Logo({ size = 26 }: { size?: number }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 9,
        fontWeight: 800,
        letterSpacing: "-0.03em",
        fontSize: size * 0.78,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <rect x="3" y="16" width="5" height="9" rx="2.5" fill="currentColor" opacity="0.5" />
        <rect x="11.5" y="10" width="5" height="15" rx="2.5" fill="currentColor" opacity="0.75" />
        <rect x="20" y="4" width="5" height="21" rx="2.5" fill="currentColor" />
        <path
          d="M1.5 12.5h25"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeDasharray="3 2.6"
          opacity="0.9"
        />
      </svg>
      Yards
    </span>
  );
}
