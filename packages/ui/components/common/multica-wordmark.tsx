import { cn } from "../../lib/utils";
import { WORDMARK, WORDMARK_STROKE } from "../../lib/multica-brand";

interface StellarsueWordmarkProps extends React.ComponentProps<"svg"> {
  /**
   * Write the letters along their centre lines and bring the star mark in
   * (M1, ~2s), starting after this many ms. Omit for the static mark.
   */
  writeDelayMs?: number;
  /** Accessible name; the drawn letters carry no text. */
  title?: string;
}

const LETTER_MS = 150;
const STAR_AFTER_MS = 6 * LETTER_MS + 420;

/**
 * The Stellarsue wordmark. Colour follows `currentColor`; height follows `className`
 * (1em default), measured from the top of the star to the baseline.
 */
export function StellarsueWordmark({
  writeDelayMs,
  title = "Stellarsue",
  className,
  ...props
}: StellarsueWordmarkProps) {
  const write = writeDelayMs != null;
  return (
    <svg
      viewBox={WORDMARK.viewBox}
      role="img"
      aria-label={title}
      fill="none"
      stroke="currentColor"
      strokeWidth={WORDMARK_STROKE}
      className={cn("inline-block h-[1em] w-auto shrink-0 overflow-visible text-stellarsue-blue", className)}
      {...props}
    >
      {WORDMARK.letters.map((letter, i) => (
        <g key={i}>
          <path
            d={letter.d}
            pathLength={write ? 1 : undefined}
            className={write ? "stellarsue-write" : undefined}
            style={write ? { animationDelay: `${writeDelayMs + i * LETTER_MS}ms` } : undefined}
          />
          {letter.star ? (
            <path
              d={letter.star}
              fill="currentColor"
              stroke="none"
              className={cn("stellarsue-star", write && "stellarsue-star-in")}
              style={write ? { animationDelay: `${writeDelayMs + STAR_AFTER_MS}ms` } : undefined}
            />
          ) : null}
        </g>
      ))}
    </svg>
  );
}

/** @deprecated Use StellarsueWordmark for new call sites. */
export const MulticaWordmark = StellarsueWordmark;
