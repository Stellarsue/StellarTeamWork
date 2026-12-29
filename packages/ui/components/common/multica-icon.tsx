import type { CSSProperties } from "react";
import { cn } from "../../lib/utils";
import {
  ICON_TILE_RADIUS,
  STAR_ARM_ANGLES,
  iconStar,
  iconStarTransform,
  starArmPath,
} from "../../lib/multica-brand";

export type StellarsueIconMode =
  /** The mark at rest. */
  | "static"
  /** The centre opens and the arms light up in turn: an agent at work, loading, waiting. */
  | "think"
  /**
   * Tile pops in, arms grow out of the centre as the star turns into place.
   * Sign-in only: loading screens use `think`, so the intro never plays twice
   * or gets cut off when loading finishes early.
   */
  | "intro";

/** @deprecated Use StellarsueIconMode for new call sites. */
export type MulticaIconMode = StellarsueIconMode;

interface StellarsueIconProps extends Omit<React.ComponentProps<"svg">, "mode"> {
  mode?: StellarsueIconMode;
  /** `circle` is the avatar form. */
  shape?: "square" | "circle";
  /**
   * Rendered size in px. Sets width/height and picks the optical size (24px and
   * below draws a bigger, heavier star). Omit to size with `className` (1em
   * default); the small optical size is used then.
   */
  size?: number;
  /** Accessible name. Without one the mark is decorative. */
  title?: string;
}

const INTRO_AT_S = 0.15;
const ARM_STAGGER_MS = 55;
/** Think: one lap of the eight arms. */
const THINK_LAP_MS = 800;
/** Think: the open centre, in the star's grid. */
const THINK_HOLE = 15;

/**
 * The Stellarsue icon: a soft-blue rounded tile with a white star.
 */
export function StellarsueIcon({
  mode = "static",
  shape = "square",
  size,
  title,
  className,
  style,
  ...props
}: StellarsueIconProps) {
  const { scale, stroke } = iconStar(size, shape);
  const intro = mode === "intro";
  const tileClass = "fill-stellarsue-blue";
  const starClass = "fill-white";
  const delay = (ms: number | string): CSSProperties => ({
    animationDelay: typeof ms === "number" ? `${ms}ms` : ms,
  });

  const arms = (variant: "static" | "grow" | "think") =>
    STAR_ARM_ANGLES.map((angle, k) => (
      <g key={angle} transform={`rotate(${angle} 50 50)`}>
        <path
          d={starArmPath(stroke, variant === "think" ? THINK_HOLE : 0)}
          className={cn(
            starClass,
            variant === "grow" && "multica-arm-grow",
            variant === "think" && "multica-arm-fade",
          )}
          style={
            variant === "grow"
              ? delay(INTRO_AT_S * 1000 + k * ARM_STAGGER_MS)
              : variant === "think"
                ? delay(k * (THINK_LAP_MS / STAR_ARM_ANGLES.length) - THINK_LAP_MS)
                : undefined
          }
        />
      </g>
    ));

  return (
    <svg
      viewBox="0 0 100 100"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn("inline-block shrink-0", size == null && "size-[1em]", intro && "multica-pop", className)}
      style={{ ...(size != null && { width: size, height: size }), ...(intro && delay("0.1s")), ...style }}
      {...props}
    >
      {shape === "circle" ? (
        <circle cx={50} cy={50} r={50} className={tileClass} />
      ) : (
        <rect width={100} height={100} rx={ICON_TILE_RADIUS} className={tileClass} />
      )}
      <g transform={iconStarTransform(scale)}>
        {mode === "static" ? arms("static") : null}
        {mode === "think" ? arms("think") : null}
        {mode === "intro" ? (
          <g className="multica-settle" style={delay(INTRO_AT_S * 1000)}>
            {arms("grow")}
          </g>
        ) : null}
      </g>
    </svg>
  );
}

/** @deprecated Use StellarsueIcon for new call sites. */
export const MulticaIcon = StellarsueIcon;
