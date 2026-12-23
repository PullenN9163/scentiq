import { BottleArt, NOZZLE, type BottleScent } from "./blend-bottle";
import type { SprayStatus } from "./spray-control";
import styles from "./blend.module.css";

export type FlaskLayer = BottleScent;

/**
 * The bottle as a still drawing, for browsers without WebGL. It holds the same single blended
 * liquid as the 3D bottle and answers the same spray button. Decorative; the recipe beside it
 * says everything in text.
 */
export function Flask({ layers, name = null, fill = 1, spraying = "idle" }: { layers: readonly FlaskLayer[]; name?: string | null; fill?: number; spraying?: SprayStatus }) {
  const { x, y } = NOZZLE;
  return (
    <svg className={styles.flask} viewBox="-106 -158 272 302" aria-hidden="true" focusable="false" data-spraying={spraying}>
      <BottleArt layers={layers} name={name} fill={fill} pumpClassName={styles.flaskPump} />
      <path className={styles.flaskMist} d={`M${x + 6} ${y} L${x + 134} ${y - 18} Q${x + 148} ${y + 14} ${x + 134} ${y + 46} Z`} fill="#f4f1ec" />
    </svg>
  );
}
