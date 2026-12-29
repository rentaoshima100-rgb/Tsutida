// 動画を調べる道具（MediaPipe）の部品を、サイトの中に置く。外のサイトから読み込まないようにするため。
// npm run build の最初に動く。写した先（public/video-tools/wasm）は、リポジトリには入れない
import { cpSync, mkdirSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const to = path.join(root, "public/video-tools/wasm");
mkdirSync(to, { recursive: true });
for (const [pkg, name] of [["tasks-audio", "audio_wasm_internal"], ["tasks-vision", "vision_wasm_internal"]]) {
  for (const ext of ["js", "wasm"]) cpSync(path.join(root, "node_modules/@mediapipe", pkg, "wasm", `${name}.${ext}`), path.join(to, `${name}.${ext}`));
}
console.log("動画を調べる道具の部品を public/video-tools/wasm に置きました");
