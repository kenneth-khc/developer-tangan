// Copies the demo data from frontend/data.js (the vanilla app's MOCK object) into src/data/demo.json, so ui-preview
// runs on exactly the same dummy data. Run again whenever frontend/data.js changes: npm run sync-data
import { readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import vm from "node:vm"

const root = fileURLToPath(new URL("..", import.meta.url))
const source = readFileSync(`${root}../frontend/data.js`, "utf8")
const context = {}
vm.runInNewContext(`${source}\nthis.MOCK = MOCK`, context)
writeFileSync(`${root}src/data/demo.json`, `${JSON.stringify(context.MOCK, null, 2)}\n`)
console.log("src/data/demo.json updated from frontend/data.js")
