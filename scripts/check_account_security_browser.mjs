/** Owner-authorized browser acceptance against a disposable real Django fixture.
 * Never print credentials, browser exceptions, request bodies or cookie values.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const backend = new URL(process.env.BIMS_SECURITY_BACKEND_URL);
assert.ok(
  backend.hostname === "127.0.0.1" &&
    !["8000", "5432", "55432", "6379"].includes(backend.port),
  "isolated backend required",
);
const token = process.env.BIMS_SECURITY_CONTROL_TOKEN;
assert.ok(token && token.length >= 40, "isolated control required");
const browser = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
].find(existsSync);
assert.ok(browser, "existing browser required");
const dist = resolve(root, "frontend/dist");
const profile = resolve(
  root,
  ".local",
  `account-security-browser-${Date.now()}`,
);
await mkdir(profile, { recursive: true });
const mime = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const requestPaths = [];
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  requestPaths.push(req.url); // URL leak inspection in memory; never printed.
  if (pathname.startsWith("/api/")) {
    const upstream = httpRequest(
      new URL(req.url, backend),
      { method: req.method, headers: req.headers },
      (response) => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      },
    );
    upstream.on("error", () => {
      res.writeHead(503);
      res.end();
    });
    req.pipe(upstream);
    return;
  }
  // The private fixture-control route is never proxied into the browser origin.
  if (pathname.startsWith("/__security_fixture__")) {
    res.writeHead(404);
    res.end();
    return;
  }
  const file = resolve(dist, pathname.slice(1));
  if (file !== dist && !file.startsWith(dist + sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  try {
    const path = extname(pathname) ? file : resolve(dist, "index.html");
    res.writeHead(200, {
      "Content-Type": mime[extname(path)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(await readFile(path));
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://localhost:${server.address().port}`;
const child = spawn(
  browser,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { windowsHide: true, stdio: "ignore" },
);
child.on("error", () => {});
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function eventually(check, label) {
  for (let i = 0; i < 200; i++) {
    try {
      const result = await check();
      if (result) return result;
    } catch {
      /* bounded wait */
    }
    await pause(50);
  }
  throw new Error(label);
}
async function control(operation, extra = {}) {
  const response = await fetch(new URL("/__security_fixture__/", backend), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-BIMS-Test-Control": token,
    },
    body: JSON.stringify({ operation, ...extra }),
  });
  assert.ok(response.status === 200, "fixture command failed");
  return response.json();
}
const sensitive = new Set();
const remember = (value) => {
  sensitive.add(value);
  return value;
};
const permanent = () =>
  remember(`Synthetic-${randomBytes(24).toString("base64url")}!`);
let socket;
let stage = "startup";
try {
  const devtools = await eventually(
    async () =>
      (await readFile(resolve(profile, "DevToolsActivePort"), "utf8"))
        .trim()
        .split("\n"),
    "browser launch",
  );
  socket = new WebSocket(`ws://127.0.0.1:${devtools[0]}${devtools[1]}`);
  await new Promise((done, reject) => {
    socket.addEventListener("open", done);
    socket.addEventListener("error", reject);
  });
  let sequence = 0;
  const pending = new Map();
  const responses = [];
  socket.addEventListener("message", ({ data }) => {
    const result = JSON.parse(data);
    if (result.method === "Network.responseReceived") {
      responses.push({
        sessionId: result.sessionId,
        ...result.params.response,
      });
    }
    if (!result.id) return;
    const handler = pending.get(result.id);
    if (!handler) return;
    pending.delete(result.id);
    if (result.error) handler.reject(new Error("browser protocol failure"));
    else handler.resolve(result.result);
  });
  function command(method, params = {}, sessionId) {
    const id = ++sequence;
    return new Promise((resolveCommand, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`browser command timeout (${method})`));
      }, 15000);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolveCommand(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      socket.send(
        JSON.stringify({
          id,
          method,
          params,
          ...(sessionId ? { sessionId } : {}),
        }),
      );
    });
  }
  async function tab() {
    const context = await command("Target.createBrowserContext");
    const target = await command("Target.createTarget", {
      url: "about:blank",
      browserContextId: context.browserContextId,
    });
    const { sessionId } = await command("Target.attachToTarget", {
      targetId: target.targetId,
      flatten: true,
    });
    await command("Page.enable", {}, sessionId);
    await command("Network.enable", {}, sessionId);
    const evaluate = async (expression) => {
      const result = await command(
        "Runtime.evaluate",
        { expression, returnByValue: true, awaitPromise: true },
        sessionId,
      );
      if (result.exceptionDetails) throw new Error("browser evaluation failed");
      return result.result.value;
    };
    const visit = async (path = "/") => {
      await command("Page.navigate", { url: origin + path }, sessionId);
      await eventually(
        () =>
          evaluate(
            "document.readyState === 'complete' && !!document.querySelector('main, .bims-admin')",
          ),
        "page render",
      );
    };
    const fetchAPI = (
      path,
      payload,
      method = payload === undefined ? "GET" : "POST",
    ) =>
      evaluate(`(async () => {
      let csrfResponse = await fetch('/api/v1/auth/csrf/');
      if (csrfResponse.status === 401) csrfResponse = await fetch('/api/v1/auth/csrf/');
      if (csrfResponse.status === 429) return {status:429,data:{},cache:csrfResponse.headers.get('cache-control'),retryAfter:csrfResponse.headers.get('retry-after')};
      const csrf = await csrfResponse.json();
      const response = await fetch('/api/v1/' + ${JSON.stringify(path)}, {method:${JSON.stringify(method)}, headers:{'Content-Type':'application/json','X-CSRFToken':csrf.csrfToken}, ${payload === undefined ? "" : `body:JSON.stringify(${JSON.stringify(payload)}),`} cache:'no-store'});
      let data; try { data = await response.json(); } catch { data = {}; }
      return {status:response.status,data,cache:response.headers.get('cache-control'),retryAfter:response.headers.get('retry-after')};
    })()`);
    const fill = (selector, value) =>
      evaluate(`(() => {
      const field = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input',{bubbles:true})); field.dispatchEvent(new Event('change',{bubbles:true})); return true;
    })()`);
    const click = (text) =>
      evaluate(
        `(() => { const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!button || button.disabled) return false; button.click(); return true; })()`,
      );
    await visit();
    return {
      sessionId,
      targetId: target.targetId,
      browserContextId: context.browserContextId,
      evaluate,
      visit,
      fetchAPI,
      fill,
      click,
    };
  }
  const { accounts } = await control("bootstrap");
  for (const account of Object.values(accounts))
    if (account.password) remember(account.password);
  const issuer = await tab();
  const staff = await tab();
  const peer = await tab();
  const admin = await tab();
  async function navigateAdministration(page, section, shortcut) {
    await eventually(
      () => page.evaluate(`(() => {
        const section = ${JSON.stringify(section)};
        const shortcut = ${JSON.stringify(shortcut)};

        const visible = (button) =>
          button && !button.disabled &&
          button.getClientRects().length > 0;

        const navigation = document.querySelector(
          'nav[aria-label="Administration"]'
        );

        if (!navigation) return false;

        const buttons = [...navigation.querySelectorAll('button')];

        const current = buttons.find(button =>
          button.getAttribute('aria-current') === 'page' &&
          button.textContent.trim() === section
        );

        if (visible(current)) return true;

        const heading = document.querySelector(
          'main.bims-admin-content > h1'
        );

        const activePage = buttons.find(button =>
          button.getAttribute('aria-current') === 'page' &&
          visible(button)
        );

        if (
          activePage &&
          heading?.textContent.trim() === section
        ) {
          return true;
        }

        const direct = buttons.find(button =>
          button.textContent.trim() === section && visible(button)
        );

        if (direct) {
          direct.click();
          return false;
        }

        const shortcutButton = [...document.querySelectorAll(
          'button[aria-label]'
        )].find(button =>
          button.getAttribute('aria-label') === shortcut &&
          visible(button)
        );

        if (shortcutButton) {
          shortcutButton.click();
          return false;
        }

        const overview = buttons.find(button =>
          button.textContent.trim() === 'Overview' &&
          visible(button)
        );

        if (
          overview &&
          overview.getAttribute('aria-current') !== 'page'
        ) {
          overview.click();
        }

        return false;
      })()`),
      "administration navigation: " + section,
    );
  }

  async function loginUI(page, account, password) {
    await command("Page.bringToFront", {}, page.sessionId);
    await page.visit();
    await eventually(
      () => page.evaluate("!!document.querySelector('#username')"),
      "login form",
    );
    await page.fill("#username", account.username);
    await page.fill("#password", password);
    assert.ok(await page.click("Sign in"), "login submit");
  }
  async function verifyUI(page, name, advance = false) {
    await eventually(
      () => page.evaluate("!!document.querySelector('#administrator-code')"),
      "MFA challenge",
    );
    const { code } = await control("code", { name, advance });
    await page.fill("#administrator-code", code);
    assert.ok(await page.click("Verify and continue"), "MFA submit");
  }
  async function issue(page, account) {
    const response = await page.fetchAPI(
      `administration/accounts/${account.id}/temporary-password/`,
      {},
    );
    assert.ok(
      response.status === 200 && response.cache.includes("no-store"),
      "protected issuance",
    );
    return remember(response.data.temporary_password);
  }
  async function changeUI(page, current, next, confirmation = next) {
    await page.fill("#current-password", current);
    await page.fill("#new-password", next);
    await page.fill("#confirm-password", confirmation);
    assert.ok(await page.click("Change password"), "change submit");
  }
  stage = "authorized-issuance-and-disclosure";
  assert.ok(
    (
      await peer.fetchAPI(
        `administration/accounts/${accounts.staff.id}/temporary-password/`,
        {},
      )
    ).status === 403,
    "unauthorized issuer denied",
  );
  await loginUI(issuer, accounts.issuer, accounts.issuer.password);
  await verifyUI(issuer, "issuer");
  await eventually(
    () => issuer.evaluate("!!document.querySelector('.bims-admin')"),
    "issuer workspace",
  );
  stage = "staff-identity-creation-and-first-role";
  await eventually(
    () => issuer.evaluate(
      `(() => {
        const button = document.querySelector(
          'button[aria-label="Open staff directory"]'
        );
        if (!button || button.disabled || !button.getClientRects().length) {
          return false;
        }
        button.click();
        return true;
      })()`,
    ),
    "staff directory navigation",
  );
  await eventually(() => issuer.click("Add staff"), "new identity form");
  await eventually(
    () => issuer.evaluate("!!document.querySelector('input[name=username]')"),
    "identity fields mounted",
  );
  await issuer.fill(
    'input[name="username"]',
    "synthetic-browser-created-staff",
  );
  await issuer.fill('input[name="display_name"]', "Synthetic Created Staff");
  assert.ok(
    await issuer.evaluate("!document.querySelector('select[name=role]')"),
    "creation has no role input",
  );
  assert.ok(await issuer.click("Create staff identity"), "create identity");
  await eventually(
    () =>
      issuer.evaluate(
        "!!document.getElementById('assign-role-synthetic-browser-created-staff')",
      ),
    "created row",
  );
  const previousStaff = accounts.staff;
  accounts.staff = await control("bind_onboarding");
  const initialPath = `administration/accounts/${accounts.staff.id}/`;
  assert.equal(
    (await issuer.fetchAPI(initialPath + "temporary-password/", {})).status,
    403,
    "unassigned credential denied",
  );
  assert.equal(
    (await issuer.fetchAPI(initialPath + "deactivate/", {})).status,
    403,
    "unassigned deactivation denied",
  );
  assert.equal(
    (
      await peer.fetchAPI("auth/login/", {
        username: accounts.staff.username,
        password: permanent(),
      })
    ).status,
    401,
    "unassigned login denied",
  );
  assert.deepEqual(
    await control("onboarding_audit"),
    { created: 1, assigned: 0, denied: 0, issued: 0 },
    "creation has no role or credential side effect",
  );
  assert.ok(
    await issuer.evaluate(
      "document.getElementById('assign-role-synthetic-browser-created-staff').click();true",
    ),
    "open first assignment",
  );
  await eventually(
    () => issuer.evaluate("!!document.querySelector('form select')"),
    "first-role panel mounted",
  );
  assert.ok(
    await issuer.evaluate("document.querySelector('form select').value === ''"),
    "no default role",
  );
  await issuer.evaluate(
    "(() => {const field=document.querySelector('form select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(field,'barangay_staff');field.dispatchEvent(new Event('change',{bubbles:true}));})()",
  );
  await issuer.evaluate(
    "document.querySelector('#role-assignment-title').parentElement.querySelector('input[type=checkbox]').click()",
  );
  await eventually(
    () => issuer.click("Confirm role assignment"),
    "confirm first assignment",
  );
  await eventually(
    async () => (await control("onboarding_audit")).assigned === 1,
    "first assignment audit",
  );
  assert.deepEqual(
    await control("onboarding_audit"),
    { created: 1, assigned: 1, denied: 0, issued: 0 },
    "assignment issues no credential",
  );
  assert.equal(
    (
      await issuer.fetchAPI(initialPath + "initial-role/", {
        role: "health_worker",
        expected_revision: "1",
      })
    ).status,
    409,
    "consumed first assignment conflicts",
  );
  assert.equal(
    (await issuer.fetchAPI(initialPath + "activation/", {})).status,
    403,
    "new-origin initial token denied",
  );
  console.log(
    "PASS distinct identity creation, first assignment, stale denial audit and initial-token prohibition",
  );
  stage = "existing-role-change-review";
  await eventually(
    () => issuer.evaluate("!document.getElementById('role-assignment-title')"),
    "first-role panel completed",
  );
  await eventually(
    () =>
      issuer.evaluate(
        `(() => {const row=[...document.querySelectorAll('tbody tr')].find(row=>row.querySelector('small')?.textContent.trim()===${JSON.stringify(previousStaff.username)});const button=[...(row?.querySelectorAll('button')||[])].find(button=>button.textContent.trim()==='Change role');if(!button||button.disabled)return false;button.click();return true;})()`,
      ),
    "open existing role change",
  );
  await eventually(
    () => issuer.evaluate("!!document.querySelector('form select')"),
    "existing role panel mounted",
  );
  await issuer.evaluate(
    "(() => {const field=document.querySelector('form select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(field,'health_worker');field.dispatchEvent(new Event('change',{bubbles:true}));})()",
  );
  await issuer.evaluate(
    "document.querySelector('#role-assignment-title').parentElement.querySelector('input[type=checkbox]').click()",
  );
  await eventually(
    () => issuer.click("Confirm role assignment"),
    "confirm existing role change",
  );
  await eventually(
    async () => (await control("changed_role_state")).revision === 3,
    "role change committed",
  );
  assert.deepEqual(
    await control("changed_role_state"),
    {
      role: "health_worker",
      revision: 3,
      pending: false,
      active: false,
      reason: "review_required",
      audits: 1,
    },
    "pending role change requires review and cannot restore initial eligibility",
  );
  assert.equal(
    (
      await issuer.fetchAPI(
        `administration/accounts/${previousStaff.id}/temporary-password/`,
        {},
      )
    ).status,
    403,
    "role change blocks initial issuance",
  );
  console.log(
    "PASS explicit existing-role change retains inactive review and removes initial eligibility",
  );
  await navigateAdministration(
      issuer,
      "Account recovery",
      "Open account recovery",
    );
  await issuer.evaluate(`window.confirm=()=>true`);
  stage = "controlled-reactivation";
  const returning = accounts.reactivation;
  const returningPage = await tab();
  assert.ok(
    (
      await returningPage.fetchAPI("auth/login/", {
        username: returning.username,
        password: returning.password,
      })
    ).status === 200,
    "old returning-account session established",
  );
  await control("deactivate_reactivation");
  await command("Page.bringToFront", {}, issuer.sessionId);
  await issuer.visit();
  await eventually(
    () => issuer.evaluate("!!document.querySelector('.bims-admin')"),
    "issuer workspace after reload",
  );
  await issuer.evaluate("window.confirm=()=>true");
  await navigateAdministration(
    issuer,
    "Account recovery",
    "Open account recovery",
  );
  const rowAction = (account, click = false) =>
    issuer.evaluate(`(() => {
    const row=[...document.querySelectorAll('tbody tr')].find(r=>r.querySelector('small')?.textContent.trim()===${JSON.stringify(account.username)});
    const button=row?.querySelector('button');
    if(!button)return null;const result={text:button.textContent.trim(),disabled:button.disabled};
    if(${click}&&!button.disabled)button.click();return result;
  })()`);
  await eventually(
    async () => (await rowAction(returning))?.text === "Reactivate account",
    "eligible reactivation action",
  );
  assert.ok(
    (await rowAction(accounts.ineligible)).text !== "Reactivate account",
    "active account has no reactivation action",
  );
  const reviewReason =
    "Synthetic identity and eligibility reviewed for return to duty.";
  const operationCodes = await control("code", {
    name: "issuer",
    advance: true,
  });
  const operationCode = remember(operationCodes.code);
  const reactivatePayload = {
    reason: reviewReason,
    code: operationCode,
    review_confirmed: true,
  };
  const reactivatePath = (account) =>
    `administration/accounts/${account.id}/reactivate/`;
  async function assertDenialAudit(count, ineligible, mfa) {
    const audit = await control("denial_audit");
    assert.ok(
      audit.count === count &&
        audit.sanitized &&
        audit.categories.target_ineligible === ineligible &&
        audit.categories.mfa_rejected === mfa &&
        audit.categories.target_unavailable === 0,
      "durable sanitized denial accounting",
    );
  }
  await assertDenialAudit(0, 0, 0);
  async function reactivateAPI(account, payload) {
    const beforeAudit = (await control("denial_audit")).count;
    let result = await issuer.fetchAPI(reactivatePath(account), payload);
    if (result.status === 429) {
      assert.ok(
        (await control("denial_audit")).count === beforeAudit,
        "rate denial has no durable audit event",
      );
      const seconds = Number(result.retryAfter);
      assert.ok(
        Number.isInteger(seconds) &&
          seconds > 0 &&
          seconds <= 60 &&
          result.cache.includes("no-store"),
        "real MFA admission interval",
      );
      console.log(
        "PASS shared MFA rate limit preserved; reactivation probe honors Retry-After",
      );
      await pause((seconds + 1) * 1000);
      result = await issuer.fetchAPI(reactivatePath(account), payload);
    }
    return result;
  }
  assert.ok(
    (await reactivateAPI(accounts.ineligible, reactivatePayload)).status ===
      403,
    "ineligible API denied",
  );
  await assertDenialAudit(1, 1, 0);
  for (const overrides of [
    { reason: "" },
    { review_confirmed: false },
    { code: "" },
  ]) {
    assert.ok(
      (await reactivateAPI(returning, { ...reactivatePayload, ...overrides }))
        .status === 400,
      "required reactivation input denied",
    );
  }
  await assertDenialAudit(1, 1, 0);
  const invalidCode = operationCodes.invalid_code;
  assert.ok(
    (
      await reactivateAPI(returning, {
        ...reactivatePayload,
        code: invalidCode,
      })
    ).status === 403,
    "invalid operation MFA denied",
  );
  await assertDenialAudit(2, 1, 1);
  await rowAction(returning, true);
  stage = "reactivation-review-form";
  assert.ok(
    !(await issuer.click("Confirm reactivation")),
    "incomplete review disabled",
  );
  await issuer.evaluate(
    `(() => { const field=document.querySelector('.bims-reactivation textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(reviewReason)});field.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.bims-reactivation input[type=checkbox]').click();})()`,
  );
  await issuer.fill(
    ".bims-reactivation input[inputmode=numeric]",
    operationCode,
  );
  const responseCount = responses.length;
  assert.ok(
    await issuer.click("Confirm reactivation"),
    "reviewed reactivation submitted",
  );
  const reactivationResponse = await eventually(
    () =>
      responses
        .slice(responseCount)
        .find(
          (result) =>
            result.sessionId === issuer.sessionId &&
            result.url.endsWith("/reactivate/"),
        ),
    "reactivation HTTP response",
  );
  assert.ok(
    reactivationResponse.status === 200,
    `reactivation HTTP success (status ${reactivationResponse.status})`,
  );
  assert.ok(
    Object.entries(reactivationResponse.headers).some(
      ([key, value]) =>
        key.toLowerCase() === "cache-control" && value.includes("no-store"),
    ),
    "private reactivation response",
  );
  const reactivatedPassword = remember(
    await eventually(
      () =>
        issuer.evaluate(
          "document.querySelector('.bims-admin-panel code')?.textContent",
        ),
      "reactivation private credential",
    ),
  );
  stage = "reactivation-replay-and-old-session";
  await assertDenialAudit(2, 1, 1);
  assert.ok(
    (await reactivateAPI(accounts.reactivation_peer, reactivatePayload))
      .status === 403,
    "operation MFA replay denied on second eligible target",
  );
  await assertDenialAudit(3, 1, 2);
  assert.ok(
    [401, 403].includes((await returningPage.fetchAPI("session/")).status),
    "old session rejected after reactivation",
  );
  assert.ok(
    (
      await returningPage.fetchAPI("auth/login/", {
        username: returning.username,
        password: returning.password,
      })
    ).status === 401,
    "old password rejected",
  );
  await issuer.click("Dismiss credential");
  const noDisclosure = () =>
    issuer.evaluate("!document.querySelector('.bims-admin-panel code')");
  assert.ok(await noDisclosure(), "reactivation credential dismissed");
  stage = "reactivation-mandatory-password-change";
  await loginUI(returningPage, returning, reactivatedPassword);
  await eventually(
    () =>
      returningPage.evaluate("!!document.querySelector('#current-password')"),
    "reactivated mandatory change",
  );
  for (const endpoint of [
    "residents/",
    "overview/",
    "readiness/",
    "administration/overview/",
  ]) {
    assert.ok(
      (await returningPage.fetchAPI(endpoint)).status === 403,
      "reactivated operational gate",
    );
  }
  const changeResponseCount = responses.length;
  await changeUI(returningPage, reactivatedPassword, permanent());
  const returningChangeResponse = await eventually(
    () =>
      responses
        .slice(changeResponseCount)
        .find(
          (result) =>
            result.sessionId === returningPage.sessionId &&
            result.url.endsWith("/auth/password-change/"),
        ),
    "reactivated password-change HTTP response",
  );
  assert.ok(
    returningChangeResponse.status === 200,
    `reactivated password-change HTTP success (status ${returningChangeResponse.status})`,
  );
  await eventually(
    () =>
      returningPage.evaluate(
        "document.body.textContent.includes('Workspace access pending')",
      ),
    "reactivated password-change UI completion",
  );
  const returningSession = await returningPage.fetchAPI("session/");
  assert.ok(
    returningSession.status === 200 &&
      returningSession.data.password_change_required === false,
    "reactivated password-change session completion",
  );
  await command("Page.bringToFront", {}, issuer.sessionId);
  async function discloseAgain() {
    await navigateAdministration(
      issuer,
      "Account recovery",
      "Open account recovery",
    );
    await eventually(async () => {
      const action = await rowAction(returning);
      return action?.text === "Issue temporary password" && !action.disabled;
    }, "active recovery action");
    await rowAction(returning, true);
    remember(
      await eventually(
        () =>
          issuer.evaluate(
            "document.querySelector('.bims-admin-panel code')?.textContent",
          ),
        "private credential redisclosure",
      ),
    );
  }
  await discloseAgain();
  stage = "reactivation-disclosure-navigation";
  await navigateAdministration(
    issuer,
    "Overview",
    "Overview",
  );
  assert.ok(await noDisclosure(), "navigation clears credential");
  await discloseAgain();
  stage = "reactivation-disclosure-background";
  // Separate incognito contexts have separate windows; activating one does not
  // hide the other's document. A second tab in the issuer's context does.
  const foregroundTab = await command("Target.createTarget", {
    url: "about:blank",
    browserContextId: issuer.browserContextId,
    newWindow: false,
    background: false,
  });
  await command("Target.activateTarget", { targetId: foregroundTab.targetId });
  await eventually(
    () => issuer.evaluate("document.hidden"),
    "actual browser background transition",
  );
  assert.ok(await noDisclosure(), "background clears credential");
  await command("Page.bringToFront", {}, issuer.sessionId);
  await eventually(
    () => issuer.evaluate("!document.hidden"),
    "issuer foreground restored",
  );
  await command("Target.closeTarget", { targetId: foregroundTab.targetId });
  await discloseAgain();
  stage = "reactivation-disclosure-disconnect";
  await command(
    "Network.emulateNetworkConditions",
    { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 },
    issuer.sessionId,
  );
  await eventually(noDisclosure, "disconnect clears credential");
  await command(
    "Network.emulateNetworkConditions",
    {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    },
    issuer.sessionId,
  );
  await eventually(
    () => issuer.evaluate("!!document.querySelector('.bims-admin')"),
    "issuer reconnect",
  );
  await discloseAgain();
  stage = "reactivation-disclosure-timeout-and-query-cache";
  await pause(61000);
  assert.ok(await noDisclosure(), "reactivation recovery disclosure timeout");
  // Inspect the actual QueryClient without serializing secrets into evidence.
  const queryEvidence = await issuer.evaluate(
    `(() => {const root=document.getElementById('root');const key=Object.keys(root).find(k=>k.startsWith('__reactContainer$'));const fiber=root[key];const stack=[fiber.stateNode?.current||fiber];while(stack.length){const node=stack.pop();if(node.memoizedProps?.client?.getQueryCache)return JSON.stringify(node.memoizedProps.client.getQueryCache().getAll().map(q=>q.state.data));if(node.child)stack.push(node.child);if(node.sibling)stack.push(node.sibling);}return null;})()`,
  );
  assert.ok(
    typeof queryEvidence === "string" &&
      [...sensitive].every((value) => !queryEvidence.includes(value)),
    "query cache has no credentials",
  );
  console.log(
    "PASS controlled reactivation eligibility, review, fresh/replayed MFA, private disclosure lifecycle, old credential/session rejection and mandatory change",
  );

  stage = "authorized-issuance-and-disclosure";

  await eventually(
    () =>
      issuer.evaluate(
        `(() => { const row=[...document.querySelectorAll('tbody tr')].find(r=>r.textContent.includes(${JSON.stringify(accounts.staff.username)})); const button=row?.querySelector('button'); if(!button||button.disabled)return false;button.click();return true;})()`,
      ),
    "initial provisioning action",
  );
  const firstPassword = remember(
    await eventually(
      () =>
        issuer.evaluate(
          "document.querySelector('.bims-admin-panel code')?.textContent",
        ),
      "one-time display",
    ),
  );
  await issuer.click("Dismiss credential");
  assert.ok(
    await issuer.evaluate("!document.querySelector('.bims-admin-panel code')"),
    "disclosure dismissal",
  );
  await issuer.evaluate(
    `(() => {const row=[...document.querySelectorAll('tbody tr')].find(r=>r.textContent.includes(${JSON.stringify(accounts.staff.username)}));row.querySelector('button').click();})()`,
  );
  remember(
    await eventually(
      () =>
        issuer.evaluate(
          "document.querySelector('.bims-admin-panel code')?.textContent",
        ),
      "timed disclosure",
    ),
  );
  await pause(61000);
  assert.ok(
    await issuer.evaluate("!document.querySelector('.bims-admin-panel code')"),
    "one-minute disclosure expiry",
  );
  const temporary = await issue(issuer, accounts.staff);
  assert.ok(
    (
      await peer.fetchAPI("auth/login/", {
        username: accounts.staff.username,
        password: firstPassword,
      })
    ).status === 401,
    "reissue invalidates prior credential",
  );
  console.log(
    "PASS authorized issuance, one-time disclosure cleanup, unauthorized denial and reissue",
  );

  stage = "mandatory-change-and-offline";
  await loginUI(staff, accounts.staff, temporary);
  await eventually(
    () => staff.evaluate("!!document.querySelector('#current-password')"),
    "mandatory form",
  );
  assert.ok(
    (
      await peer.fetchAPI("auth/login/", {
        username: accounts.staff.username,
        password: temporary,
      })
    ).status === 200,
    "peer temporary login",
  );
  for (const endpoint of [
    "residents/",
    "health/workspace/",
    "overview/",
    "administration/overview/",
    "readiness/",
  ]) {
    assert.ok(
      (await staff.fetchAPI(endpoint)).status === 403,
      "direct workspace bypass denied",
    );
  }
  assert.ok(
    await staff.evaluate(`(async()=>{
    const root=document.getElementById('root');const key=Object.keys(root).find(k=>k.startsWith('__reactContainer$'));
    const fiber=root[key];const stack=[fiber.stateNode?.current||fiber];let client;
    while(stack.length){const node=stack.pop();if(node.memoizedProps?.client?.getQueryCache){client=node.memoizedProps.client;break;}if(node.child)stack.push(node.child);if(node.sibling)stack.push(node.sibling);}
    if(!client)return false;client.setQueryData(['acceptance-private-sentinel'],{value:'synthetic-private-cache'});
    await client.refetchQueries({queryKey:['session']});return client.getQueryData(['acceptance-private-sentinel'])===undefined;
  })()`),
    "private query reconciliation",
  );
  // A synthetic envelope with the real vault schema tests owner reconciliation.
  await staff.evaluate(
    `new Promise((done,reject)=>{const r=indexedDB.open('bims-offline-vault',1);r.onupgradeneeded=()=>r.result.createObjectStore('snapshots',{keyPath:'key'});r.onsuccess=()=>{const db=r.result;const tx=db.transaction('snapshots','readwrite');tx.objectStore('snapshots').put({key:'staff-registry',owner:${JSON.stringify(accounts.staff.username)},createdAt:Date.now(),expiresAt:Date.now()+60000,failedAttempts:0,salt:[1],iv:[1],ciphertext:[1]});tx.oncomplete=()=>{db.close();done(true)};};r.onerror=()=>reject(new Error('vault fixture failed'))})`,
  );
  await staff.visit("/field/map");
  await eventually(
    () => staff.evaluate("!!document.querySelector('#current-password')"),
    "direct route mandatory gate",
  );
  assert.ok(
    await staff.evaluate(
      `new Promise(done=>{const r=indexedDB.open('bims-offline-vault',1);r.onsuccess=()=>{const db=r.result;const q=db.transaction('snapshots').objectStore('snapshots').get('staff-registry');q.onsuccess=()=>{const gone=!q.result;db.close();done(gone)}}})`,
    ),
    "offline owner purge",
  );
  await command(
    "Network.emulateNetworkConditions",
    { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 },
    staff.sessionId,
  );
  await eventually(
    () =>
      staff.evaluate(
        "document.body.textContent.includes('Online connection required')",
      ),
    "restricted offline denial",
  );
  assert.ok(
    await staff.evaluate(
      "!document.querySelector('.field-workspace, .offline-records')",
    ),
    "no offline workspace",
  );
  await command(
    "Network.emulateNetworkConditions",
    {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    },
    staff.sessionId,
  );
  await eventually(
    () => staff.evaluate("!!document.querySelector('#current-password')"),
    "reconnected password gate",
  );
  console.log(
    "PASS mandatory workspace gate, direct API denial, offline exclusion and owner reconciliation",
  );

  stage = "password-validation-and-session-invalidation";
  const next = permanent();
  await changeUI(staff, temporary, next, next + "different");
  assert.ok(
    await staff.evaluate(
      "document.querySelector('[role=alert]')?.textContent.includes('do not match')",
    ),
    "confirmation mismatch",
  );
  await changeUI(staff, temporary, "1234567890123456");
  await eventually(
    () =>
      staff.evaluate(
        "document.querySelector('[role=alert]')?.textContent.includes('numeric')",
      ),
    "server validator rejection",
  );
  const before = await command("Network.getCookies", {}, staff.sessionId);
  await changeUI(staff, temporary, next);
  await eventually(
    () =>
      staff.evaluate(
        "document.body.textContent.includes('Workspace access pending')",
      ),
    "successful change keeps operational isolation",
  );
  const after = await command("Network.getCookies", {}, staff.sessionId);
  assert.ok(
    before.cookies.find((c) => c.name === "sessionid")?.value !==
      after.cookies.find((c) => c.name === "sessionid")?.value,
    "current session rotated",
  );
  assert.ok(
    [401, 403].includes((await peer.fetchAPI("session/")).status),
    "peer session invalidated",
  );
  assert.ok(
    (await staff.fetchAPI("session/")).data.password_change_required === false,
    "restriction cleared after success",
  );
  console.log(
    "PASS confirmation/password validation, successful change, current rotation and peer invalidation",
  );

  stage = "administrator-mfa-preservation";
  const adminTemporary = await issue(issuer, accounts.administrator);
  await loginUI(admin, accounts.administrator, adminTemporary);
  await eventually(
    () => admin.evaluate("!!document.querySelector('#administrator-code')"),
    "administrator first MFA",
  );
  const adminNext = permanent();
  assert.ok(
    (
      await admin.fetchAPI("auth/password-change/", {
        current_password: adminTemporary,
        new_password: adminNext,
        confirmation: adminNext,
      })
    ).status === 403,
    "MFA required before change",
  );
  await verifyUI(admin, "administrator");
  await eventually(
    () => admin.evaluate("!!document.querySelector('#current-password')"),
    "administrator password gate",
  );
  await changeUI(admin, adminTemporary, adminNext);
  await eventually(
    () => admin.evaluate("!!document.querySelector('#administrator-code')"),
    "fresh MFA after change",
  );
  assert.ok(
    (await admin.fetchAPI("administration/overview/")).status === 403,
    "old MFA binding cleared",
  );
  const replay = await control("code", { name: "administrator" });
  assert.ok(
    (await admin.fetchAPI("administration/mfa/verify/", { code: replay.code }))
      .status === 403,
    "MFA replay denied after change",
  );
  await verifyUI(admin, "administrator", true);
  await eventually(
    () => admin.evaluate("!!document.querySelector('.bims-admin')"),
    "preserved authenticator workspace access",
  );
  console.log(
    "PASS administrator MFA required, enrollment preserved and fresh post-change challenge",
  );

  stage = "expiry-and-activation-mutual-invalidation";
  const expiring = await issue(issuer, accounts.staff);
  assert.ok(
    (
      await peer.fetchAPI("auth/login/", {
        username: accounts.staff.username,
        password: expiring,
      })
    ).status === 200,
    "pre-expiry restricted login",
  );
  await control("expire", { name: "staff" });
  assert.ok(
    (
      await peer.fetchAPI("auth/password-change/", {
        current_password: expiring,
        new_password: next,
        confirmation: next,
      })
    ).status === 403,
    "expired authenticated change denied",
  );
  assert.ok(
    (await peer.fetchAPI("auth/logout/", {})).status === 200,
    "expired session can logout",
  );
  assert.ok(
    (
      await peer.fetchAPI("auth/login/", {
        username: accounts.staff.username,
        password: expiring,
      })
    ).status === 401,
    "expired login denied",
  );
  const activation = accounts.activation;
  const firstToken = await issuer.fetchAPI(
    `administration/accounts/${activation.id}/activation/`,
    {},
  );
  assert.ok(firstToken.status === 200, "activation issuance");
  remember(firstToken.data.activation_token);
  const activationTemporary = await issue(issuer, activation);
  const activationNext = permanent();
  assert.ok(
    !(
      await control("complete", {
        token: firstToken.data.activation_token,
        password: activationNext,
      })
    ).accepted,
    "temporary issuance invalidates activation token",
  );
  const secondToken = await issuer.fetchAPI(
    `administration/accounts/${activation.id}/activation/`,
    {},
  );
  assert.ok(secondToken.status === 200, "second activation issuance admitted");
  remember(secondToken.data.activation_token);
  assert.ok(
    (
      await peer.fetchAPI("auth/login/", {
        username: activation.username,
        password: activationTemporary,
      })
    ).status === 401,
    "activation issuance invalidates temporary credential",
  );
  const completedActivation = await control("complete", {
    token: secondToken.data.activation_token,
    password: activationNext,
  });
  assert.ok(
    completedActivation.accepted,
    `valid activation completes: ${JSON.stringify(completedActivation)}`,
  );
  assert.ok(
    (
      await issuer.fetchAPI(
        `administration/accounts/${activation.id}/deactivate/`,
        {},
      )
    ).status === 200,
    "administrative deactivation",
  );
  assert.ok(
    (
      await issuer.fetchAPI(
        `administration/accounts/${activation.id}/temporary-password/`,
        {},
      )
    ).status === 403,
    "deactivated temporary recovery denied",
  );
  assert.ok(
    (
      await issuer.fetchAPI(
        `administration/accounts/${activation.id}/activation/`,
        {},
      )
    ).status === 403,
    "deactivated token recovery denied",
  );
  console.log(
    "PASS expiry denial and activation-token/temporary-password mutual invalidation",
  );


  stage = "extended-role-policy-browser";

  await command("Page.bringToFront", {}, issuer.sessionId);

  await navigateAdministration(
    issuer,
    "Overview",
    "Overview",
  );

  await eventually(
    () => issuer.click("Accounts"),
    "accounts navigation",
  );

  await navigateAdministration(
    issuer,
    "Roles & permissions",
    "Open roles and permissions",
  );

  await eventually(
    () => issuer.evaluate(
      `!!document.querySelector('[aria-label="System roles"]') &&
       !!document.querySelector('.bims-policy-roles button')`
    ),
    "valid role policy rendered",
  );

  const policy = await issuer.fetchAPI(
    "administration/accounts/role-policies/",
  );

  assert.ok(
    policy.status === 200 &&
    policy.cache?.includes("no-store") &&
    policy.data.roles?.length === 4,
    "private role policy contract",
  );

  console.log("PASS real browser role policy rendering");

  stage = "extended-individual-permission-browser";

  await eventually(
    () => issuer.click("Individual permissions"),
    "individual permission navigation",
  );

  await eventually(
    () => issuer.evaluate(
      `document.querySelector(
        '[aria-label="Permission views"] button[aria-pressed="true"]'
      )?.textContent.trim() === "Individual permissions"`
    ),
    "individual permission view selected",
  );

  await eventually(
    () => issuer.click("Role policies"),
    "return to role policy",
  );

  await eventually(
    () => issuer.evaluate(
      `!!document.querySelector('[aria-label="System roles"]')`
    ),
    "role policy restored",
  );

  console.log("PASS individual permission navigation");

  stage = "extended-security-events-browser";

  await eventually(
    () => issuer.click("Security"),
    "security navigation",
  );

  await navigateAdministration(
    issuer,
    "Security events",
    "Open security events",
  );

  await eventually(
    () => issuer.evaluate(
      `!!document.querySelector(
        '[aria-label="Security event records"]'
      ) || !!document.querySelector(
        '#security-events-heading'
      )`
    ),
    "security events workspace",
  );

  stage = "extended-administrative-audit-browser";

  await eventually(
    () => issuer.click("Audit"),
    "audit navigation",
  );

  await navigateAdministration(
    issuer,
    "Audit trail",
    "Open audit trail",
  );

  await eventually(
    () => issuer.evaluate(
      `!!document.querySelector(
        '#administrative-audit-heading'
      )`
    ),
    "administrative audit workspace",
  );

  for (const scope of [
    "security-events",
    "administrative-audit",
  ]) {
    const result = await issuer.fetchAPI(
      `administration/accounts/${scope}/`,
    );

    assert.ok(
      result.status === 200 &&
      result.cache?.includes("no-store") &&
      result.data.page === 1 &&
      result.data.page_size === 25 &&
      Array.isArray(result.data.results) &&
      result.data.results.length > 0,
      "private administrative event response",
    );

    for (const event of result.data.results) {
      assert.ok(
        Object.keys(event).sort().join(",") ===
        [
          "id",
          "occurred_at",
          "action",
          "label",
          "category",
          "outcome",
          "actor_username",
        ].sort().join(","),
        "event projection excludes private metadata",
      );
    }
  }

  console.log(
    "PASS security events and administrative audit navigation and private API projection",
  );



  stage = "extended-permission-mutations";

  await command("Page.bringToFront", {}, issuer.sessionId);

  await eventually(
    () => issuer.click("Accounts"),
    "permission accounts navigation",
  );

  await navigateAdministration(
    issuer,
    "Roles & permissions",
    "Open roles and permissions",
  );

  await eventually(
    () => issuer.click("Individual permissions"),
    "open individual permissions",
  );

  const permissionSubject = accounts.permission_subject;
  const permissionBefore = await control("permission_state");

  assert.equal(permissionBefore.grant_count, 0);
  assert.equal(permissionBefore.grant_audits, 0);
  assert.equal(permissionBefore.revoke_audits, 0);

  await eventually(
    () => issuer.evaluate(
      '!!document.querySelector(\'input[placeholder="Name or username"]\')'
    ),
    "permission account search",
  );

  await issuer.fill(
    'input[placeholder="Name or username"]',
    permissionSubject.username,
  );

  await eventually(
    () => issuer.evaluate(`(() => {
      const button = [...document.querySelectorAll(
        '.bims-permission-account-list button'
      )].find(button =>
        button.querySelector('span')?.textContent.trim()
          === ${JSON.stringify(permissionSubject.username)}
      );

      if (!button || button.disabled) return false;
      button.click();
      return true;
    })()`),
    "select eligible permission account",
  );

  await eventually(
    () => issuer.click("Assign permission"),
    "open permission assignment",
  );

  await issuer.fill(
    'input[placeholder="RES-XXXXXXXXXX"]',
    permissionBefore.reference,
  );

  await eventually(
    () => issuer.click("Find resident"),
    "resolve synthetic resident",
  );

  await eventually(
    () => issuer.evaluate(
      'document.body.innerText.includes("Synthetic Permission")'
    ),
    "resident identity displayed",
  );

  async function reviewPermissionMutation(operation) {
    const submitLabel = operation === "grant"
      ? "Confirm assignment"
      : "Confirm revocation";

    assert.ok(
      !(await issuer.click(submitLabel)),
      "unreviewed permission mutation blocked",
    );

    await issuer.evaluate(`(() => {
      const form = document.querySelector(
        'form.bims-reactivation'
      );

      const reason = form.querySelector('textarea');

      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype, 'value'
      ).set.call(
        reason,
        'Synthetic browser permission change reviewed.'
      );

      reason.dispatchEvent(
        new Event('input', {bubbles:true})
      );

      for (const checkbox of form.querySelectorAll(
        'input[type=checkbox]'
      )) {
        if (!checkbox.checked) checkbox.click();
      }
    })()`);

    const code = remember(
      (await control("code", {
        name: "issuer",
        advance: true,
      })).code
    );

    await issuer.fill(
      'form.bims-reactivation input[inputmode=numeric]',
      code,
    );

    await eventually(
      () => issuer.click(submitLabel),
      "submit reviewed permission mutation",
    );
  }

  await reviewPermissionMutation("grant");

  await eventually(
    () => issuer.evaluate(
      'document.body.innerText.includes("Permission assignment confirmed")'
    ),
    "permission assignment confirmation",
  );

  const permissionGranted = await control("permission_state");

  assert.equal(permissionGranted.grant_count, 1);
  assert.equal(permissionGranted.grant_audits, 1);
  assert.equal(permissionGranted.revoke_audits, 0);

  assert.equal(
    BigInt(permissionGranted.revision),
    BigInt(permissionBefore.revision) + 1n,
  );

  await eventually(
    () => issuer.evaluate(
      `document.body.innerText.includes(
        ${JSON.stringify(permissionBefore.record_id)}
      )`
    ),
    "stored permission record displayed",
  );

  console.log(
    "PASS real browser permission assignment, revision and audit",
  );

  stage = "extended-permission-revocation";

  await eventually(
    () => issuer.click("Revoke"),
    "open stored permission revocation",
  );

  await reviewPermissionMutation("revoke");

  await eventually(
    () => issuer.evaluate(
      'document.body.innerText.includes("Permission revocation confirmed")'
    ),
    "permission revocation confirmation",
  );

  const permissionRevoked = await control("permission_state");

  assert.equal(permissionRevoked.grant_count, 0);
  assert.equal(permissionRevoked.grant_audits, 1);
  assert.equal(permissionRevoked.revoke_audits, 1);

  assert.equal(
    BigInt(permissionRevoked.revision),
    BigInt(permissionGranted.revision) + 1n,
  );

  console.log(
    "PASS real browser permission revocation, revision and audit",
  );

  stage = "extended-authenticator-recovery";

  await command("Page.bringToFront", {}, issuer.sessionId);

  await eventually(
    () => issuer.click("Security"),
    "recovery security navigation",
  );

  await navigateAdministration(
    issuer,
    "Account recovery",
    "Open account recovery",
  );

  const recoveryTarget = accounts.recovery_target;
  const recoveryBefore = await control("recovery_state");

  assert.ok(
    !recoveryBefore.pending &&
    recoveryBefore.confirmed &&
    recoveryBefore.accepted_step_present &&
    recoveryBefore.authorization_audits === 0,
    "initial recovery credential state",
  );

  await eventually(
    () => issuer.evaluate(`(() => {
      const row = [...document.querySelectorAll('tbody tr')]
        .find(row => row.querySelector('small')?.textContent.trim()
          === ${JSON.stringify(recoveryTarget.username)});
      const button = [...(row?.querySelectorAll('button') || [])]
        .find(button => button.textContent.trim() === 'Recover authenticator');
      if (!button || button.disabled) return false;
      button.click();
      return true;
    })()`),
    "open dedicated authenticator recovery review",
  );

  await eventually(
    () => issuer.evaluate(
      "!!document.getElementById('authenticator-recovery-heading')"
    ),
    "authenticator recovery form",
  );

  assert.ok(
    !(await issuer.click("Authorize recovery")),
    "incomplete recovery review denied",
  );

  await issuer.evaluate(`(() => {
    const panel = document.getElementById(
      'authenticator-recovery-heading'
    ).parentElement;

    const field = panel.querySelector('textarea');

    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype, 'value'
    ).set.call(
      field,
      'Synthetic administrator identity and recovery reviewed.'
    );

    field.dispatchEvent(new Event('input', {bubbles:true}));

    panel.querySelector('input[type=checkbox]').click();
  })()`);

  const recoveryCode = remember(
    (await control("code", {
      name: "issuer",
      advance: true,
    })).code
  );

  await issuer.fill(
    '.bims-reactivation input[inputmode=numeric]',
    recoveryCode,
  );

  const recoveryResponseCount = responses.length;

  await eventually(
    () => issuer.click("Authorize recovery"),
    "submit reviewed authenticator recovery",
  );

  const recoveryResponse = await eventually(
    () => responses.slice(recoveryResponseCount).find(
      result =>
        result.sessionId === issuer.sessionId &&
        result.url.endsWith(
          `/${recoveryTarget.id}/authenticator-recovery/`
        )
    ),
    "authenticator recovery HTTP response",
  );

  assert.equal(
    recoveryResponse.status,
    200,
    "authenticator recovery HTTP success",
  );

  assert.ok(
    Object.entries(recoveryResponse.headers).some(
      ([key, value]) =>
        key.toLowerCase() === "cache-control" &&
        value.includes("no-store")
    ),
    "private recovery response",
  );

  const recoveryAfter = await control("recovery_state");

  assert.ok(
    recoveryAfter.pending &&
    !recoveryAfter.confirmed &&
    !recoveryAfter.accepted_step_present &&
    BigInt(recoveryAfter.revision) ===
      BigInt(recoveryBefore.revision) + 1n &&
    recoveryAfter.authorization_audits === 1,
    "durable authenticator recovery transition",
  );

  await eventually(
    () => issuer.evaluate(`(() => {
      const row = [...document.querySelectorAll('tbody tr')]
        .find(row => row.querySelector('small')?.textContent.trim()
          === ${JSON.stringify(recoveryTarget.username)});
      return row?.textContent.includes('Awaiting operator enrollment');
    })()`),
    "pending operator enrollment displayed",
  );

  console.log(
    "PASS real browser reviewed MFA recovery, revision transition, audit and pending enrollment",
  );

  stage = "leakage-and-logout";
  for (const page of [issuer, staff, peer, admin, returningPage]) {
    const storage = await page.evaluate(
      `(async()=>{const data={url:location.href,local:{...localStorage},session:{...sessionStorage},caches:[],indexed:[]};for(const name of await caches.keys()){const cache=await caches.open(name);for(const req of await cache.keys()){const r=await cache.match(req);const type=r.headers.get('content-type')||'';data.caches.push({url:req.url,body:type.includes('json')||type.includes('text')||type.includes('javascript')?await r.text():''});}}for(const info of await indexedDB.databases()){await new Promise((done,reject)=>{const request=indexedDB.open(info.name);request.onerror=reject;request.onsuccess=()=>{const db=request.result;const stores=[...db.objectStoreNames];if(!stores.length){db.close();done();return;}const tx=db.transaction(stores);for(const name of stores){const read=tx.objectStore(name).getAll();read.onsuccess=()=>data.indexed.push(read.result);}tx.oncomplete=()=>{db.close();done();};};});}return JSON.stringify(data)})()`,
    );
    assert.ok(
      [...sensitive].every((value) => !storage.includes(value)),
      "no storage, URL or Cache API credential leakage",
    );
    if (page === admin) {
      assert.ok(await page.click("Sign out"), "secure UI logout action");
      await eventually(
        () =>
          page.evaluate(
            "!!document.querySelector('#username') || document.body.textContent.includes('Cannot reach the staff service') || document.body.textContent.includes('Online connection required')",
          ),
        "UI logout completes session check",
      );
    } else {
      let logout = await page.fetchAPI("auth/logout/", {});
      if (logout.status === 429) {
        const seconds = Number(logout.retryAfter);
        assert.ok(
          Number.isInteger(seconds) &&
            seconds > 0 &&
            seconds <= 60 &&
            logout.cache.includes("no-store"),
          "real logout admission preserves bounded retry",
        );
        console.log(
          "PASS real logout admission limit preserved; probe honors Retry-After",
        );
        await pause((seconds + 1) * 1000);
        logout = await page.fetchAPI("auth/logout/", {});
      }
      assert.equal(
        logout.status,
        200,
        `secure logout response (context ${[issuer, staff, peer, admin, returningPage].indexOf(page)})`,
      );
    }
    let afterLogout = await page.fetchAPI("session/");
    if (afterLogout.status === 429) {
      const seconds = Number(afterLogout.retryAfter);
      assert.ok(
        Number.isInteger(seconds) &&
          seconds > 0 &&
          seconds <= 60 &&
          afterLogout.cache.includes("no-store"),
        "real admission denial has bounded Retry-After",
      );
      console.log(
        "PASS real anonymous admission limit preserved; logout probe honors Retry-After",
      );
      await pause((seconds + 1) * 1000);
      afterLogout = await page.fetchAPI("session/");
    }
    assert.ok(
      afterLogout.status === 403,
      `secure logout invalidates session (status ${afterLogout.status}, context ${[issuer, staff, peer, admin].indexOf(page)})`,
    );
    if (
      page === admin &&
      !(await page.evaluate("!!document.querySelector('#username')"))
    ) {
      // Shared anonymous admission can deny App's post-logout identity read.
      // After real Retry-After, use the existing explicit retry UI.
      (await page.click("Try again")) || (await page.click("Check connection"));
      await eventually(
        () => page.evaluate("!!document.querySelector('#username')"),
        "post-admission retry returns to login",
      );
    }
  }
  assert.ok(
    [...sensitive].every((value) =>
      requestPaths.every((path) => !path.includes(value)),
    ),
    "no credential in request paths",
  );
  assert.ok(
    (await control("leaks", { secrets: [...sensitive] })).clean,
    "no audit or application-log credential leakage",
  );
  console.log(
    "PASS browser storage/URL/cache and audit/log leak checks plus secure logout",
  );
  console.log(
    "PASS synthetic real-HTTP browser acceptance complete; secrets redacted",
  );
} catch (error) {
  console.log(`FAIL synthetic browser stage: ${stage}; ${error.message}`);
  process.exitCode = 1;
} finally {
  socket?.close();
  child.kill();
  await new Promise((done) => server.close(done));
}
