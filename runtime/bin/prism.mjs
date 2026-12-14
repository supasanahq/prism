#!/usr/bin/env node
import { componentCommand, ComponentError } from "../src/components.mjs";
import { once } from "node:events";
import manifest from "../package.json" with { type: "json" };
import { dispatch, requests } from "../src/protocol.mjs";

async function emit(event) {
  if (!process.stdout.write(JSON.stringify(event) + "\n")) await once(process.stdout, "drain");
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--version") {
  console.log(manifest.version);
} else if (args.length === 1 && args[0] === "--help") {
  console.log(
    "Prism by Halleyfy\nprism project.OPERATION [JSON]   init, inspect, validate, edit, split, restore, import, still, export\nprism capabilities   List installed operations\nprism                Read JSON lines on stdin\nprism components\nprism plan|setup COMPONENT DIRECTORY MANIFEST_SHA256\nprism remove|rollback COMPONENT",
  );
} else if (["components", "setup", "plan", "rollback", "remove"].includes(args[0])) {
  try {
    await emit({ id: "cli", protocol: 1, type: "result", data: await componentCommand(args) });
  } catch (error) {
    process.exitCode = 2;
    await emit({
      id: "cli",
      protocol: 1,
      type: "error",
      error: {
        code: error instanceof ComponentError ? error.code : "component_io_error",
        message:
          error instanceof ComponentError
            ? error.message
            : "Could not read or activate a component.",
        field: "component",
        remedy:
          error instanceof ComponentError && error.code === "component_retired"
            ? error.message
            : "Check the component inventory, permissions and verified release digest.",
        retryable: false,
      },
    });
  }
} else if (args.length) {
  const op =
    args.length === 1 || (args.length === 2 && args[0].startsWith("project.")) ? args[0] : "";
  let params = {};
  if (args.length === 2) {
    try {
      params = JSON.parse(args[1]);
    } catch {
      params = null;
    }
  }
  for await (const event of dispatch({ id: "cli", protocol: 1, op, params })) {
    if (event.type === "error") process.exitCode = 2;
    if (event.type !== "progress") await emit(event);
  }
} else {
  for await (const item of requests(process.stdin)) {
    if ("request" in item) {
      for await (const event of dispatch(item.request)) await emit(event);
    } else await emit(item);
  }
}
