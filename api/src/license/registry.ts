import { aic } from "./museums/aic.js";
import { cleveland } from "./museums/cleveland.js";
import { europeana } from "./museums/europeana.js";
import { met } from "./museums/met.js";
import { nga } from "./museums/nga.js";
import { rijks } from "./museums/rijks.js";
import { smithsonian } from "./museums/smithsonian.js";
import { smk } from "./museums/smk.js";
import type { Checker } from "./types.js";

/** Museum name (the `museum` column) to its check. A new museum is one file in museums/ and one line here. */
export const CHECKERS: Record<string, Checker> = { cleveland, nga, smithsonian, europeana, met, rijks, smk, aic };
/** Left out unless asked for with `--museum aic`. */
export const SKIPPED_BY_DEFAULT = ["aic"];
