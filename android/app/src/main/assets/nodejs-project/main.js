const bridge = process._linkedBinding("rn_bridge");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");

const workspaceDir = process.argv[2] || process.cwd();
const dataDir = process.argv[3] || process.cwd();
const modulesDir = (process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean)[0] || path.join(__dirname, "..", "nodejs-modules");

function reply(payload) {
  try {
    bridge.sendMessage("shell", JSON.stringify(payload));
  } catch (error) {
    // Ignore send failures when the app is gone.
  }
}

function resolveCwd(cwd) {
  if (!cwd) return workspaceDir;
  const resolved = path.resolve(workspaceDir, cwd);
  if (resolved !== workspaceDir && !resolved.startsWith(workspaceDir + path.sep)) {
    return workspaceDir;
  }
  return resolved;
}

function shellEnv() {
  return Object.assign({}, process.env, {
    PATH: "/system/bin:/system/xbin:/vendor/bin:/product/bin",
    HOME: dataDir,
    TMPDIR: dataDir,
  });
}

function tokenize(command) {
  const tokens = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = pattern.exec(command)) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3]);
  }
  return tokens;
}

function splitChain(command) {
  const list = [];
  let current = "";
  let quote = null;
  let pendingOp = null;
  const push = () => {
    const text = current.trim();
    if (text) list.push({ op: pendingOp, text });
    current = "";
  };
  let index = 0;
  while (index < command.length) {
    const ch = command[index];
    if (quote) {
      current += ch;
      if (ch === quote && command[index - 1] !== "\\") quote = null;
      index += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      index += 1;
      continue;
    }
    const two = command.slice(index, index + 2);
    if (two === "&&" || two === "||") {
      push();
      pendingOp = two;
      index += 2;
      continue;
    }
    if (ch === ";" || ch === "\n") {
      push();
      pendingOp = ";";
      index += 1;
      continue;
    }
    current += ch;
    index += 1;
  }
  push();
  return list;
}

function runShell(id, command, cwd, timeoutMs) {
  return new Promise((resolve) => {
    let child;
    try {
      child = cp.spawn("/system/bin/sh", ["-c", command], {
        cwd,
        env: shellEnv(),
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      reply({ type: "stderr", id, data: String((error && error.message) || error) + "\n" });
      resolve(127);
      return;
    }
    let done = false;
    let timer = null;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch (error) {}
      }, timeoutMs);
    }
    const finish = (code) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve(code);
    };
    child.stdout.on("data", (data) => reply({ type: "stdout", id, data: data.toString("utf8") }));
    child.stderr.on("data", (data) => reply({ type: "stderr", id, data: data.toString("utf8") }));
    child.on("error", (error) => {
      reply({ type: "stderr", id, data: String((error && error.message) || error) + "\n" });
      finish(127);
    });
    child.on("close", (code, signal) => finish(code === null ? (signal ? 128 : 1) : code));
  });
}

function isBusyHandle(handle, ignore) {
  if (!handle) return false;
  if (ignore.indexOf(handle) !== -1) return false;
  const name = handle.constructor ? handle.constructor.name : "";
  return (
    name === "Timeout" ||
    name === "Server" ||
    name === "Socket" ||
    name === "TLSSocket" ||
    name === "ChildProcess" ||
    name === "Worker"
  );
}

// Runs JavaScript inside the already running Node runtime (nodejs-mobile
// cannot spawn a second node process on Android), capturing console output
// and waiting for async work to settle before replying.
function runInProcess(id, runner, cwd, budgetMs) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    const originalOut = process.stdout.write.bind(process.stdout);
    const originalErr = process.stderr.write.bind(process.stderr);
    process.stdout.write = function (chunk, encoding, callback) {
      stdout += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      if (typeof encoding === "function") encoding();
      else if (typeof callback === "function") callback();
      return true;
    };
    process.stderr.write = function (chunk, encoding, callback) {
      stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      if (typeof encoding === "function") encoding();
      else if (typeof callback === "function") callback();
      return true;
    };
    const previousCwd = process.cwd();
    const originalSetTimeout = global.setTimeout;
    const originalClearTimeout = global.clearTimeout;
    const originalSetInterval = global.setInterval;
    const originalClearInterval = global.clearInterval;
    const trackedTimers = new Set();
    global.setTimeout = function (fn, ms) {
      const extra = Array.prototype.slice.call(arguments, 2);
      let id;
      const wrapped = function () {
        trackedTimers.delete(id);
        return typeof fn === "function" ? fn.apply(this, arguments) : undefined;
      };
      id = originalSetTimeout.apply(null, [wrapped, ms].concat(extra));
      trackedTimers.add(id);
      return id;
    };
    global.clearTimeout = function (id) {
      trackedTimers.delete(id);
      return originalClearTimeout(id);
    };
    global.setInterval = function (fn, ms) {
      const extra = Array.prototype.slice.call(arguments, 2);
      const id = originalSetInterval.apply(null, [fn, ms].concat(extra));
      trackedTimers.add(id);
      return id;
    };
    global.clearInterval = function (id) {
      trackedTimers.delete(id);
      return originalClearInterval(id);
    };
    const originalExit = process.exit;
    process.exit = function (exitCode) {
      const error = new Error("__process_exit__");
      error.__exitCode = typeof exitCode === "number" ? exitCode : exitCode ? 1 : 0;
      throw error;
    };
    let code = 0;
    try {
      process.chdir(cwd);
      runner();
    } catch (error) {
      if (error && typeof error === "object" && typeof error.__exitCode === "number") {
        code = error.__exitCode;
      } else {
        stderr += ((error && error.stack) || String(error)) + "\n";
        code = 1;
      }
    } finally {
      process.exit = originalExit;
    }

    const started = Date.now();
    const cap = Math.max(200, Math.min(budgetMs || 4000, 8000));
    let done = false;
    let poll = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (poll) originalClearTimeout(poll);
      global.setTimeout = originalSetTimeout;
      global.clearTimeout = originalClearTimeout;
      global.setInterval = originalSetInterval;
      global.clearInterval = originalClearInterval;
      process.stdout.write = originalOut;
      process.stderr.write = originalErr;
      try {
        process.chdir(previousCwd);
      } catch (error) {}
      if (stdout) reply({ type: "stdout", id, data: stdout });
      if (stderr) reply({ type: "stderr", id, data: stderr });
      resolve(code);
    };
    const check = () => {
      const handles =
        typeof process._getActiveHandles === "function" ? process._getActiveHandles() : [];
      const requests =
        typeof process._getActiveRequests === "function" ? process._getActiveRequests() : [];
      const ignore = [poll, process.stdout, process.stderr, process.stdin];
      const busy =
        trackedTimers.size > 0 ||
        requests.length > 0 ||
        handles.some((handle) => isBusyHandle(handle, ignore));
      if (!busy || Date.now() - started > cap) finish();
      else poll = originalSetTimeout(check, 50);
    };
    poll = originalSetTimeout(check, 30);
  });
}

function runScript(id, scriptPath, args, cwd, budgetMs) {
  const previousArgv = process.argv;
  process.argv = ["node", scriptPath].concat(args);
  return runInProcess(
    id,
    () => {
      delete require.cache[scriptPath];
      require(scriptPath);
    },
    cwd,
    budgetMs,
  ).finally(() => {
    process.argv = previousArgv;
  });
}

function runEval(id, code, cwd, budgetMs) {
  const filename = path.join(cwd, "eval.js");
  const evalModule = { exports: {} };
  return runInProcess(
    id,
    () => {
      const fn = new Function("require", "module", "exports", "__filename", "__dirname", code);
      fn(require, evalModule, evalModule.exports, filename, cwd);
    },
    cwd,
    budgetMs,
  );
}

function runNode(id, tokens, cwd, budgetMs) {
  const script = tokens[1];
  const args = tokens.slice(2);
  if (!script || script === "-v" || script === "--version") {
    reply({ type: "stdout", id, data: "v" + process.versions.node + "\n" });
    return Promise.resolve(0);
  }
  if (script === "-e" || script === "--eval" || script === "-p" || script === "--print") {
    if (!args[0]) {
      reply({ type: "stderr", id, data: "node: missing code for -e\n" });
      return Promise.resolve(2);
    }
    const code =
      script === "-p" || script === "--print" ? "console.log(" + args[0] + ")" : args[0];
    return runEval(id, code, cwd, budgetMs);
  }
  if (script.startsWith("-")) {
    reply({ type: "stderr", id, data: "node: unsupported option " + script + " on device\n" });
    return Promise.resolve(2);
  }
  const scriptPath = path.resolve(cwd, script);
  if (!fs.existsSync(scriptPath)) {
    reply({ type: "stderr", id, data: "Cannot find module '" + scriptPath + "'\n" });
    return Promise.resolve(1);
  }
  return runScript(id, scriptPath, args, cwd, budgetMs);
}

function runBundledCli(id, scriptPath, args, cwd, budgetMs, env) {
  if (!fs.existsSync(scriptPath)) {
    reply({ type: "stderr", id, data: "Bundled CLI not found: " + scriptPath + "\n" });
    return Promise.resolve(127);
  }
  const previous = {};
  for (const key of Object.keys(env || {})) {
    previous[key] = process.env[key];
    process.env[key] = env[key];
  }
  return runScript(id, scriptPath, args, cwd, budgetMs).finally(() => {
    for (const key of Object.keys(env || {})) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

function runNpm(id, tokens, cwd, budgetMs) {
  const args = tokens.slice(1);
  const cli = path.join(modulesDir, "npm", "bin", "npm-cli.js");
  return runBundledCli(id, cli, args, cwd, budgetMs, {
    NO_COLOR: "1",
    FORCE_COLOR: "0",
    npm_config_progress: "false",
    npm_config_fund: "false",
    npm_config_audit: "false",
    npm_config_update_notifier: "false",
    npm_config_loglevel: "warn",
  });
}

function runTsc(id, tokens, cwd, budgetMs) {
  const args = tokens.slice(1);
  const cli = path.join(modulesDir, "typescript", "bin", "tsc");
  return runBundledCli(id, cli, args, cwd, budgetMs, { NO_COLOR: "1" });
}

const GIT_AUTHOR = { name: "OpenCode Mobile", email: "opencode@localhost" };

function gitStatusLabel(head, workdir, stage) {
  if (head === 0) return stage === 0 ? "??" : "A ";
  if (workdir === 0) return stage === 0 ? "D " : " D";
  if (stage === head) return " M";
  return "M ";
}

async function stageAll(git, dir) {
  const matrix = await git.statusMatrix({ fs, dir });
  let staged = 0;
  for (const row of matrix) {
    const [filepath, head, workdir, stage] = row;
    if (head === workdir && workdir === stage) continue;
    if (workdir === 0) {
      if (stage !== 0) {
        await git.remove({ fs, dir, filepath });
        staged += 1;
      }
    } else if (head === 0 && stage === 0) {
      await git.add({ fs, dir, filepath });
      staged += 1;
    } else if (workdir !== stage || head !== workdir) {
      await git.add({ fs, dir, filepath });
      staged += 1;
    }
  }
  return staged;
}

async function runGit(id, tokens, cwd, budgetMs) {
  const out = (text) => reply({ type: "stdout", id, data: text + "\n" });
  const err = (text) => reply({ type: "stderr", id, data: text + "\n" });
  try {
    const bundled = require(path.join(modulesDir, "git"));
    const git = bundled.git;
    const http = bundled.http;
    const dir = cwd;
    const args = tokens.slice(1);
    const sub = args[0] || "status";
    const rest = args.slice(1);

    if (sub === "--version" || sub === "-v") {
      out("git (isomorphic-git on-device) 1.x");
      return 0;
    }
    if (sub === "init") {
      await git.init({ fs, dir, defaultBranch: "main" });
      out("Initialized empty Git repository in " + dir);
      return 0;
    }
    if (sub === "status") {
      let branch = "main";
      try {
        branch = (await git.currentBranch({ fs, dir, fullname: false })) || "(detached)";
      } catch (e) {}
      out("On branch " + branch);
      const matrix = await git.statusMatrix({ fs, dir });
      let count = 0;
      for (const [filepath, head, workdir, stage] of matrix) {
        if (head === workdir && workdir === stage) continue;
        out(gitStatusLabel(head, workdir, stage) + " " + filepath);
        count += 1;
      }
      if (count === 0) out("nothing to commit, working tree clean");
      return 0;
    }
    if (sub === "add") {
      const targets = rest.filter((item) => !item.startsWith("-"));
      let staged = 0;
      if (targets.length === 0 || targets.includes(".") || targets.includes("-A")) {
        staged = await stageAll(git, dir);
      } else {
        for (const target of targets) {
          await git.add({ fs, dir, filepath: target.replace(/^\.\//, "") });
          staged += 1;
        }
      }
      out("Staged " + staged + " file(s).");
      return 0;
    }
    if (sub === "commit") {
      let message = "";
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "-m" || rest[i] === "--message") {
          message = rest[i + 1] || "";
          i += 1;
        } else if (rest[i].startsWith("-m") && rest[i].length > 2) {
          message = rest[i].slice(2);
        } else if (!rest[i].startsWith("-") && !message) {
          message = rest[i];
        }
      }
      if (!message.trim()) {
        err("usage: git commit -m \"message\"");
        return 1;
      }
      const staged = await stageAll(git, dir);
      const matrix = await git.statusMatrix({ fs, dir });
      const pending = matrix.filter(([, h, w, s]) => !(h === w && w === s));
      if (pending.length === 0 && staged === 0) {
        out("nothing to commit, working tree clean");
        return 0;
      }
      const sha = await git.commit({ fs, dir, message: message.trim(), author: GIT_AUTHOR });
      out("[" + sha.slice(0, 7) + "] " + message.trim());
      return 0;
    }
    if (sub === "log") {
      let depth = 6;
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "-n" && rest[i + 1]) depth = Math.max(1, Math.min(Number(rest[i + 1]) || 6, 50));
        else if (/^-\d+$/.test(rest[i])) depth = Math.max(1, Math.min(Number(rest[i].slice(1)) || 6, 50));
        else if (/^--max-count=/.test(rest[i])) depth = Math.max(1, Math.min(Number(rest[i].split("=")[1]) || 6, 50));
      }
      let commits = [];
      try {
        commits = await git.log({ fs, dir, depth });
      } catch (e) {
        out("No commits yet.");
        return 0;
      }
      for (const entry of commits) {
        const date = new Date(entry.commit.author.timestamp * 1000).toISOString().slice(0, 10);
        const message = String(entry.commit.message || "").split("\n")[0];
        out(entry.oid.slice(0, 7) + " " + date + " " + message);
      }
      return 0;
    }
    if (sub === "branch") {
      const current = await git.currentBranch({ fs, dir, fullname: false });
      const branches = await git.listBranches({ fs, dir });
      for (const name of branches) out((name === current ? "* " : "  ") + name);
      return 0;
    }
    if (sub === "checkout" || sub === "switch") {
      const name = rest.find((item) => !item.startsWith("-"));
      if (!name) {
        err("usage: git checkout <branch>");
        return 1;
      }
      await git.checkout({ fs, dir, ref: name });
      out("Switched to branch '" + name + "'");
      return 0;
    }
    if (sub === "clone") {
      const url = rest.find((item) => !item.startsWith("-"));
      if (!url) {
        err("usage: git clone <url> [directory]");
        return 1;
      }
      const positional = rest.filter((item) => !item.startsWith("-"));
      const folder = positional[1] || (url.replace(/\/+$/, "").split("/").pop() || "repo").replace(/\.git$/, "");
      const target = path.resolve(dir, folder);
      if (target !== workspaceDir && !target.startsWith(workspaceDir + path.sep)) {
        err("clone: target is outside the workspace");
        return 1;
      }
      out("Cloning into '" + folder + "' ...");
      await git.clone({
        fs,
        http,
        dir: target,
        url,
        singleBranch: true,
        depth: 1,
        onAuth: () => ({ username: process.env.GIT_TOKEN || "", password: "" }),
      });
      out("Cloned into " + target);
      return 0;
    }
    if (sub === "pull") {
      await git.pull({
        fs,
        http,
        dir,
        author: GIT_AUTHOR,
        singleBranch: true,
        onAuth: () => ({ username: process.env.GIT_TOKEN || "", password: "" }),
      });
      out("Already up to date or pulled successfully.");
      return 0;
    }
    if (sub === "push") {
      if (!process.env.GIT_TOKEN) {
        err("push 需要认证：远程地址里带 token（https://<token>@host/repo.git），或设置 GIT_TOKEN 环境变量。clone 时可用带 token 的 URL。");
      }
      const result = await git.push({
        fs,
        http,
        dir,
        onAuth: () => ({ username: process.env.GIT_TOKEN || "", password: "" }),
      });
      out("Pushed: " + JSON.stringify(result.refs ? Object.keys(result.refs) : result));
      return 0;
    }
    err("git: unsupported subcommand '" + sub + "'. Supported: init, status, add, commit, log, branch, checkout, clone, pull, push");
    return 1;
  } catch (error) {
    err(String((error && error.message) || error));
    return 1;
  }
}

async function runChain(id, command, startCwd, timeoutMs) {
  const list = splitChain(command);
  if (list.length === 0) return 0;
  const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : 0;
  let cwd = startCwd;
  let lastCode = 0;
  let timedOut = false;

  for (let index = 0; index < list.length; index++) {
    const segment = list[index];
    const shouldRun =
      segment.op === null ||
      segment.op === ";" ||
      (segment.op === "&&" && lastCode === 0) ||
      (segment.op === "||" && lastCode !== 0);
    if (!shouldRun) continue;

    let remaining = 0;
    if (deadline) {
      remaining = deadline - Date.now();
      if (remaining <= 0) {
        timedOut = true;
        break;
      }
    }
    const isLast = index === list.length - 1;

    const cdMatch = segment.text.match(/^cd(?:\s+(.*))?$/);
    if (cdMatch) {
      const target = (cdMatch[1] || "").trim().replace(/^["']|["']$/g, "");
      const next = target ? path.resolve(cwd, target) : workspaceDir;
      if (next !== workspaceDir && !next.startsWith(workspaceDir + path.sep)) {
        reply({ type: "stderr", id, data: "cd: path is outside the workspace\n" });
        lastCode = 1;
      } else {
        cwd = next;
        lastCode = 0;
      }
      continue;
    }

    const tokens = tokenize(segment.text);
    if (tokens.length === 0) continue;

    if (tokens[0] === "node") {
      lastCode = await runNode(id, tokens, cwd, 4000);
    } else if (tokens[0] === "npm" || tokens[0] === "tsc") {
      reply({
        type: "stderr",
        id,
        data: "抱歉，内嵌的 Node 运行时无法稳定运行 npm/tsc（会崩溃），已禁用。可用 node 直接运行脚本。\n",
      });
      lastCode = 127;
    } else if (tokens[0] === "git") {
      lastCode = await runGit(id, tokens, cwd, 15000);
    } else if (tokens[0] === "npx") {
      reply({
        type: "stderr",
        id,
        data: "npx is not supported on device. Install the package with npm and run it with node, or use node directly.\n",
      });
      lastCode = 127;
    } else {
      const timeoutForSegment = isLast && deadline ? Math.max(1000, remaining) : timeoutMs;
      lastCode = await runShell(id, segment.text, cwd, timeoutForSegment);
    }
    if (deadline && Date.now() >= deadline) {
      timedOut = true;
      break;
    }
  }

  if (timedOut) {
    reply({ type: "stderr", id, data: "\n[timeout after " + timeoutMs + " ms]\n" });
    return 124;
  }
  return lastCode;
}

function handleIncoming(raw) {
  let message;
  try {
    message = JSON.parse(raw);
  } catch (error) {
    return;
  }
  if (!message || typeof message.id !== "string") return;
  const cwd = resolveCwd(message.cwd);
  const id = message.id;

  const run = async () => {
    try {
      if (message.type === "exec") {
        const command = String(message.command || "");
        const timeoutMs = Math.max(0, Number(message.timeoutMs) || 0);
        const code = await runChain(id, command, cwd, timeoutMs);
        reply({ type: "exit", id, code });
      } else if (message.type === "node") {
        const tokens = ["node", String(message.file || "")].concat(
          Array.isArray(message.args) ? message.args.map(String) : [],
        );
        const code = await runNode(id, tokens, cwd, 4000);
        reply({ type: "exit", id, code });
      }
    } catch (error) {
      reply({ type: "stderr", id, data: String((error && error.stack) || error) + "\n" });
      reply({ type: "exit", id, code: 1 });
    }
  };
  void run();
}

bridge.registerChannel("shell", function (_channel, raw) {
  handleIncoming(String(raw));
});

process.on("uncaughtException", (error) => {
  reply({ type: "log", level: "error", text: "Uncaught: " + ((error && error.stack) || error) });
});
process.on("unhandledRejection", (reason) => {
  reply({ type: "log", level: "error", text: "Unhandled rejection: " + reason });
});

reply({
  type: "ready",
  version: process.version,
  platform: process.platform,
  arch: process.arch,
  workspace: workspaceDir,
});
