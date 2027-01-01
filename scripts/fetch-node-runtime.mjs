// Downloads the prebuilt nodejs-mobile runtime (libnode.so + Node headers)
// and places them where the Android native build expects them.
//
// Run from the repo root:  node scripts/fetch-node-runtime.mjs
// (or `npm run fetch:node-runtime`)
import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "18.20.4";
const TARBALL = `nodejs-mobile-react-native-${VERSION}.tgz`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = join(root, ".nodejs-mobile-tmp");

const soSrc = join(tmp, "package", "android", "libnode", "bin", "arm64-v8a", "libnode.so");
const soDest = join(root, "android", "app", "src", "main", "jniLibs", "arm64-v8a", "libnode.so");
const headersSrc = join(tmp, "package", "android", "libnode", "include", "node");
const headersDest = join(root, "android", "app", "src", "main", "cpp", "libnode", "include", "node");

function sh(command) {
  execSync(command, { stdio: "inherit", shell: true, cwd: root });
}

rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });

console.log(`Fetching nodejs-mobile-react-native@${VERSION} ...`);
sh(`npm pack nodejs-mobile-react-native@${VERSION} --pack-destination "${tmp}"`);

const tarball = join(tmp, TARBALL);
if (!existsSync(tarball)) {
  console.error(`Error: ${TARBALL} was not created.`);
  process.exit(1);
}

console.log("Extracting ...");
sh(`tar -xzf "${tarball}" -C "${tmp}"`);

if (!existsSync(soSrc)) {
  console.error(`Error: libnode.so not found in the package (${soSrc}).`);
  process.exit(1);
}

mkdirSync(dirname(soDest), { recursive: true });
mkdirSync(dirname(headersDest), { recursive: true });

console.log("Copying libnode.so ->", soDest);
cpSync(soSrc, soDest);

console.log("Copying Node headers ->", headersDest);
rmSync(headersDest, { recursive: true, force: true });
cpSync(headersSrc, headersDest, { recursive: true });

rmSync(tmp, { recursive: true, force: true });
console.log("Done. Node runtime is ready for the Android build.");
