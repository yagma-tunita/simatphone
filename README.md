# OpenCode Mobile

A mobile coding agent for Android. The app runs entirely on the phone: the chat UI,
agent loop and workspace file tools live inside an Android WebView, and model
requests go directly over HTTPS to an OpenAI-compatible endpoint (default:
OpenCode's inference API at `https://opencode.ai/inference/openai/v1`).

No computer is required at runtime.

## Features

- Streaming chat with tool calling (OpenAI-compatible `/chat/completions`)
- On-device workspace tools: `list_files`, `read_file`, `write_file`, `edit_file`, `delete_path`, `search_files`, `rename_path`, `fetch_url`, `run_command`
- Embedded Node.js 18.20.4 runtime (nodejs-mobile) + `/system/bin/sh` shell for `run_command`
- Office document tools: `read_docx` / `write_docx` (Markdown to real .docx), `read_xlsx` / `write_xlsx`, `read_pptx` / `write_pptx`
- In-app Files browser and text editor: browse folders, create/open/edit/save files, delete, render Markdown, view images
- In-app document viewers: .docx (rendered HTML), .xlsx (sheet tabs and tables), .pptx (slide text)
- Multiple sessions with local persistence (Capacitor Preferences)
- Settings for API key, base URL, model (with model list loader), workspace folder and max tool steps
- Native HTTPS streaming plugin (OkHttp) so requests are not blocked by WebView CORS
- Dark, mobile-first UI with safe-area support
- Built-in web app preview: the Play button runs the workspace's `index.html` in an
  in-app WebView, inlining relative CSS/JS/image files, with a console panel that
  captures `console.*`, uncaught errors and unhandled rejections for on-device debugging

## Project layout

- `src/app` - Next.js app shell (static export)
- `src/components` - UI (chat, composer, settings, sessions drawer)
- `src/lib` - agent loop, LLM streaming client, file tools, storage
- `android` - Capacitor Android project
  - `android/app/src/main/java/com/openandroid/app/NativeHttpPlugin.java` - streaming HTTP bridge
- `OpenCode-debug.apk` - built debug APK

## Build

Requirements: Node.js 24+, JDK 21, Android SDK (platform 37, build-tools 37).

```bash
npm install
npm run fetch:node-runtime   # download nodejs-mobile (libnode.so + Node headers)
npm run build                # static export into out/
npx cap sync android         # copy web assets into the Android project
cd android
./gradlew assembleDebug
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

Note: `android/gradle/wrapper/gradle-wrapper.properties` points at the Tencent
Cloud mirror for the Gradle distribution because the default host redirects to
GitHub, which may be unreachable. Change it back to `services.gradle.org` if
needed.

## Usage

1. Install the APK on the phone (`adb install OpenCode-debug.apk` or copy it to the device).
2. Open the app, tap the settings icon and paste an API key.
   The default endpoint is OpenCode's inference API; create a key at https://opencode.ai/console.
   Any other OpenAI-compatible HTTPS endpoint can be entered instead.
3. Pick a model (the "Load" button fetches `/models` from the endpoint).
4. Chat. The agent can inspect and edit files in its workspace folder at
   `/storage/emulated/0/Android/data/com.openandroid.app/files/<workspace>`.

## Running apps on the phone

The agent writes build-free web apps (plain HTML/CSS/JS, relative paths) into the
workspace. Tap the Play button in the header to run `index.html` inside the app:
local stylesheets, scripts and images are inlined into the preview document, and a
console panel shows logs and runtime errors. Reload after the agent edits files.

## Documents

- Word (.docx): created from Markdown via `write_docx`; the agent edits by reading
  (`read_docx`), rebuilding the Markdown and writing the file again.
- Excel (.xlsx): `read_xlsx` returns rows as JSON, `write_xlsx` writes all sheets.
- PowerPoint (.pptx): `write_pptx` writes titled slides with bullets and notes;
  `read_pptx` extracts slide text.
- Markdown / text / code: full in-app editor with Markdown preview.
- Web: `fetch_url` pulls public pages as plain text for research.

Round trips can be checked with `npx tsx scripts/smoke-docs.ts`.

## Shell and Node.js runtime

The APK embeds Node.js 18.20.4 (nodejs-mobile, arm64-v8a) and a Capacitor
bridge so the agent can run commands on the phone through the `run_command` tool.

- Architecture: `assets/nodejs-project/main.js` runs in Node and talks to the
  app over the rn-bridge channels; `NodeBridgePlugin.java` starts Node in a
  background thread and forwards messages; `cpp/native-lib.cpp` + `rn-bridge.cpp`
  are the JNI glue linked against the prebuilt `jniLibs/arm64-v8a/libnode.so`.
- Available commands: `/system/bin/sh` with Android toybox utilities
  (ls, cat, cp, mv, rm, mkdir, grep, sed, awk, find, head, tail, sort, wc, ...)
  and `node script.js [args]` / `node -e "code"` executed in-process inside the
  bundled runtime (child_process.fork cannot spawn a second node on Android).
  console.log output is captured, pending timers are awaited up to 4 s before
  returning, and commands can be chained with `&&`, `||`, `;` and `cd`.
- Not available on device: npm/npx, python, git, compilers, package installs.
- Verified on a Xiaomi 14 (Android 16, arm64-v8a, 4 KB pages): shell commands,
  node -e, script files, chained commands, timeouts, web preview and document
  viewers all work.
- Node source assets live in `android/app/src/main/assets/nodejs-project/` and
  `android/app/src/main/assets/nodejs-modules/`; `npx cap sync` does not remove them.
- The app builds with the Android NDK/CMake that Gradle installs automatically
  (CMake 3.22.1, NDK chosen by AGP 9.4.1) and only ships `arm64-v8a`.
- `libnode.so` is aligned to 4 KB pages; phones running a 16 KB page-size kernel
  cannot load it.

## Limitations

- The shell is non-interactive and has no npm/python/git/compilers.
- Android native APK projects cannot be compiled on the phone: that needs a JVM, Gradle
  and the Android SDK (hundreds of MB and a full toolchain), which is not bundled.
  Apps are therefore written as build-free web apps and previewed in-app.
- PDF files can neither be generated nor edited; .pptx has a text-only viewer and
  Office files are rewritten rather than edited in place.
- The API key is kept in app preferences on the device; treat the phone accordingly.
- Debug APK is signed with the default Android debug key.
