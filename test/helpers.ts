import { loadCases } from "../eval/cases.ts";
import { loadLibrary } from "../src/library.ts";
import { packText } from "../src/prompt.ts";
import { packScope } from "../src/scope.ts";

export const lib = loadLibrary();
export const S = packText("S");
export const scopeS = packScope(S);
export const cases = loadCases();
export const c01 = cases[0]!;
