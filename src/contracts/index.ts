// Output contracts T1-T5: one flat JSON schema, instructions and a checker per task. The model may change;
// these stay. (T6 weekly trends is internal and recounted by code, so it has no model-facing contract here.)
export * from "./t1-plan.ts";
export * from "./t2-hooks.ts";
export * from "./t3-assets.ts";
export * from "./t4-revision.ts";
export * from "./t5-takes.ts";
export { checkPlan } from "../check.ts";
