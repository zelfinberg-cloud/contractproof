import { runAction } from "./index.js";

runAction().then(
  (r) => {
    process.exitCode = r.exitCode;
  },
  (e: unknown) => {
    process.stdout.write("::error::" + String((e as Error)?.message ?? e).replace(/[\r\n]/g, " ") + "\n");
    process.exitCode = 2;
  }
);
