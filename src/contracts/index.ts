// Output contracts T1-T6: one flat JSON schema, instructions and a checker per task. The model may change;
// these stay. T6 reads the client's standing rules out of review comments (src/rules/ checks plans against them).
export * from "./t1-plan.ts";
export * from "./t2-hooks.ts";
export * from "./t3-assets.ts";
export * from "./t4-revision.ts";
export * from "./t5-takes.ts";
export * from "./t6-rules.ts";
export { checkPlan } from "../check.ts";
