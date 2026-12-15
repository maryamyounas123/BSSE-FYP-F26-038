import { register } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

const rootUrl = pathToFileURL(path.resolve(process.cwd(), "src") + path.sep).href;
const code = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const target = new URL(specifier.slice(2), ${JSON.stringify(rootUrl)}).href;
    try {
      return await nextResolve(target + ".ts", context);
    } catch {
      return await nextResolve(target, context);
    }
  }
  return nextResolve(specifier, context);
}
`;
register("data:text/javascript," + encodeURIComponent(code));
