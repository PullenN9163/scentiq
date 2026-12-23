import type { ReactNode } from "react";

import type { AccordKey } from "@/lib/accord";

import { Scene } from "./scene";
import styles from "./page-scene.module.css";

/** A page that opens in the photographed room: the light sits behind its first screen and fades into the page. */
export function PageScene({ accord, tall = false, children }: { accord?: AccordKey; /** Behind a full-height opening rather than a header. */ tall?: boolean; children: ReactNode }) {
  return (
    <div className={styles.page}>
      <Scene accord={accord} className={styles.scene} />
      <div className={styles.body} data-tall={tall}>{children}</div>
    </div>
  );
}
