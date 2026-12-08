import { runRoll } from "../features/rolls/characterRollRuntime.js";

export async function run(ctx) {
  await runRoll(ctx, "h");
}
