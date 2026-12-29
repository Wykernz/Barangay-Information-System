/** Production-build layout/keyboard inspection. All API responses are synthetic. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "frontend/dist");
const evidence = resolve(root, ".local/resident-reg02a4-review");
await mkdir(evidence, { recursive: true });
const browser =
  process.env.BIMS_TEST_BROWSER ||
  [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ].find(existsSync);
assert.ok(browser, "An installed Chromium browser is required");
const id = "00000000-0000-4000-8000-000000000003";
let archived = false;
let residentWriteAttempts = 0;
let createdResident;
const syntheticResident = () => ({
  id,
  reference: "RS-SYNTHETIC-003",
  given_name: "Synthetic",
  middle_name: "Sample",
  family_name: "Resident",
  birth_date: "1990-06-15",
  sex: "Not recorded",
  created_at: "2026-12-12T00:00:00Z",
  is_archived: archived,
  residency_classification: "Resident",
  record_status: "Active",
  purok: "Synthetic Purok",
  photo_url: "/synthetic-photo.svg",
});
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    res.setHeader("Cache-Control", "no-store");
    if (path.startsWith("/api/")) {
      if (
        path === "/api/v1/residents/duplicate-check/" &&
        req.method === "POST"
      ) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        assert.ok(typeof payload.given_name === "string");
        assert.ok(typeof payload.family_name === "string");
        assert.match(payload.birth_date, /^\d{4}-\d{2}-\d{2}$/);
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({
          candidates: [],
          truncated: false,
        }));
      }
      if (req.method !== "GET") {
        assert.ok(
          path === "/api/v1/residents/" || path === `/api/v1/residents/${id}/`,
          "Only isolated synthetic resident writes are allowed",
        );
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        residentWriteAttempts++;
        if (residentWriteAttempts === 1) {
          res.writeHead(503, { "Content-Type": "application/json" });
          return res.end(
            JSON.stringify({
              detail: "Synthetic save unavailable. Please retry.",
            }),
          );
        }
        createdResident = {
          ...syntheticResident(),
          ...payload,
          id: "00000000-0000-4000-8000-000000000099",
          reference: "RS-SYNTHETIC-NEW",
          photo_url: "",
        };
        res.writeHead(201, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(createdResident));
      }
      let data = {
        results: [],
        count: 0,
        next: null,
        previous: null,
      };
      if (path === "/api/v1/session/")
        data = {
          username: "synthetic-reviewer",
          display_name: "Synthetic staff",
          health_only: false,
          managed: false,
          password_change_required: false,
          role: null,
          authorization_revision: null,
        };
      if (path === "/api/v1/residents/") {
        const records = [
          syntheticResident(),
          ...(createdResident ? [createdResident] : []),
        ];
        const archiveFilter = url.searchParams.get("is_archived");
        const results = records.filter(record =>
          archiveFilter === null ||
          String(record.is_archived) === archiveFilter
        );
        data = {
          results,
          count: results.length,
          next: null,
          previous: null,
        };
      }
      if (path === "/api/v1/residents/filter-options/")
        data = {
          puroks: ["Synthetic Purok"],
          record_statuses: ["Active"],
        };
      if (path === `/api/v1/residents/${id}/`)
        data = syntheticResident();
      if (
        createdResident &&
        path === `/api/v1/residents/${createdResident.id}/`
      )
        data = createdResident;
      if (path === "/api/v1/households/")
        data.results = [
          {
            id: "synthetic-household",
            reference: "HH-SYNTHETIC",
            label: "Synthetic household",
            is_active: true,
          },
        ];
      if (path === "/api/v1/families/")
        data.results = [
          {
            id: "synthetic-family",
            household: "synthetic-household",
            label: "Synthetic family",
            is_active: true,
          },
        ];
      if (path === "/api/v1/household-memberships/")
        data.results = [
          {
            id: "synthetic-current",
            resident: id,
            household: "synthetic-household",
            family: "synthetic-family",
            relationship: "Member",
            is_head: false,
            valid_from: "2026-01-01",
            valid_to: null,
          },
          {
            id: "synthetic-past",
            resident: id,
            household: "synthetic-old-household",
            family: "synthetic-old-family",
            relationship: "Member",
            is_head: false,
            valid_from: "2025-01-01",
            valid_to: "2025-12-31",
          },
        ];
      if (path === "/api/v1/audit/events/")
        data.results = [
          {
            id: "synthetic-event",
            target_id: id,
            action: "profiling.resident.update",
            actor_username: "synthetic-reviewer",
            occurred_at: "2026-12-12T00:00:00Z",
          },
        ];
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(data));
    }
    if (path === "/synthetic-photo.svg") {
      res.writeHead(200, { "Content-Type": "image/svg+xml" });
      return res.end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="104" height="120"><rect width="104" height="120" fill="#e4e5e7"/><circle cx="52" cy="38" r="20" fill="#73777f"/><path d="M17 108a35 40 0 0 1 70 0" fill="#73777f"/><text x="52" y="117" text-anchor="middle" font-size="9">SYNTHETIC</text></svg>',
      );
    }
    const file = resolve(dist, `.${extname(path) ? path : "/index.html"}`);
    assert.ok(file.startsWith(dist + sep));
    res.writeHead(200, {
      "Content-Type":
        {
          ".html": "text/html",
          ".js": "text/javascript",
          ".css": "text/css",
          ".svg": "image/svg+xml",
          ".png": "image/png",
          ".webmanifest": "application/manifest+json",
        }[extname(file)] || "application/octet-stream",
    });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = resolve(evidence, `browser-${Date.now()}`);
await mkdir(profile);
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
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
async function eventually(fn, label) {
  for (let n = 0; n < 120; n++) {
    if (await fn()) return;
    await delay(100);
  }
  throw new Error(`Timed out: ${label}`);
}
let socket;
try {
  let port;
  await eventually(async () => {
    try {
      port = Number(
        (await readFile(resolve(profile, "DevToolsActivePort"), "utf8")).split(
          "\n",
        )[0],
      );
      return port;
    } catch {
      return false;
    }
  }, "browser port");
  const targets = await (
    await fetch(`http://127.0.0.1:${port}/json/list`)
  ).json();
  socket = new WebSocket(
    targets.find((target) => target.type === "page").webSocketDebuggerUrl,
  );
  await new Promise((done, reject) => {
    socket.addEventListener("open", done);
    socket.addEventListener("error", reject);
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    const task = pending.get(message.id);
    if (task) {
      pending.delete(message.id);
      message.error
        ? task.reject(new Error(JSON.stringify(message.error)))
        : task.resolve(message.result);
    }
  });
  const command = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout: ${method}`));
      }, 15000);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await command("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    assert.ok(
      !result.exceptionDetails,
      JSON.stringify(result.exceptionDetails),
    );
    return result.result.value;
  };
  await command("Page.enable");
  await command("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const width of process.argv.includes("--narrow-only")
    ? [320]
    : [1440, 1024, 768, 390, 320]) {
    await command("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: width < 700,
    });
    await command("Page.navigate", { url: `${origin}/residents/${id}` });
    await eventually(
      () => evaluate("!!document.querySelector('.resident-profile-header')"),
      "profile header",
    );
    assert.ok(
      await evaluate("document.documentElement.scrollWidth <= innerWidth"),
      `No page overflow at ${width}`,
    );
    await eventually(
      () =>
        evaluate(
          "!!document.querySelector('.resident-profile-photo img')?.naturalWidth",
        ),
      "Photo is readable",
    );
    assert.ok(
      await evaluate(
        "getComputedStyle(document.querySelector('.resident-profile-identity')).display === 'block'",
      ),
      "Identity text stacks without narrow columns",
    );
    const click = (name) =>
      evaluate(
        `Array.from(document.querySelectorAll('.resident-detail-tabs button')).find(el => el.getAttribute('aria-label') === ${JSON.stringify(name)}).click()`,
      );
    await click("Household Membership");
    await eventually(
      () =>
        evaluate(
          "!!document.querySelector('a[href=\"/gis?household=synthetic-household\"]')",
        ),
      "current map link",
    );
    assert.ok(
      await evaluate(
        "!document.querySelector('a[href=\"/gis?household=synthetic-old-household\"]')",
      ),
    );
    await click("Family Relationships");
    assert.ok(
      await evaluate(
        "document.querySelector('[role=region]').textContent.includes('synthetic-old-family')",
      ),
    );
    await click("Health Information");
    assert.ok(
      await evaluate(
        "!!document.querySelector('[role=region] a[href=\"/health\"]')",
      ),
    );
    await click("Record History");
    await eventually(
      () =>
        evaluate(
          "document.querySelector('[role=region]').textContent.includes('profiling.resident.update')",
        ),
      "history",
    );
    await evaluate(
      "document.querySelector('.resident-detail-tabs button').focus()",
    );
    await command("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      text: "\r",
    });
    await command("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
    });
    await eventually(
      () =>
        evaluate(
          "document.activeElement.getAttribute('aria-pressed') === 'true' && document.querySelector('[role=region]').getAttribute('aria-label') === 'Personal Information'",
        ),
      "keyboard section activation",
    );
    await command("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
    });
    assert.ok(
      await evaluate(
        "document.activeElement.matches(':focus-visible') && getComputedStyle(document.activeElement).outlineStyle !== 'none'",
      ),
      "Visible keyboard focus",
    );
    const shot = await command("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
    });
    await writeFile(
      resolve(evidence, `active-${width}.png`),
      Buffer.from(shot.data, "base64"),
    );
    console.log(
      `PASS: active resident ${width}px, photo, sections, links, history, keyboard/focus, no overflow`,
    );
    for (const mode of ["editing", "registration"]) {
      const editing = mode === "editing";
      const title = editing ? "Edit resident" : "Register resident";
      const trigger = editing ? "Edit details" : "Add resident";
      await command("Page.navigate", {
        url: `${origin}/residents${editing ? `/${id}` : ""}`,
      });
      await eventually(
        () =>
          evaluate(
            `Array.from(document.querySelectorAll('button')).some(el => el.textContent.trim() === ${JSON.stringify(trigger)})`,
          ),
        trigger,
      );
      await evaluate(
        `Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === ${JSON.stringify(trigger)}).click()`,
      );
      await eventually(
        () => evaluate("!!document.querySelector('.resident-form-page[open]')"),
        title,
      );
      assert.equal(
        await evaluate(
          "document.querySelector('.resident-form-page h2').textContent",
        ),
        title,
      );
      assert.ok(
        await evaluate(
          "document.activeElement === document.querySelector('.resident-form-page h2')",
        ),
        "Title receives opening focus",
      );
      assert.equal(
        await evaluate("document.querySelectorAll('main').length"),
        1,
        "No duplicate main landmarks",
      );
      assert.ok(
        await evaluate(
          "document.querySelector('.resident-form-page').scrollWidth <= document.querySelector('.resident-form-page').clientWidth",
        ),
        `${mode} no overflow at ${width}`,
      );
      assert.ok(
        await evaluate(
          "Array.from(document.querySelectorAll('.resident-form-grid input, .resident-form-grid select')).every(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; })",
        ),
        "Fields fit the form width",
      );
      assert.equal(
        await evaluate(
          "document.querySelectorAll('.resident-form-navigation button').length",
        ),
        5,
      );
      assert.equal(
        await evaluate(
          "document.querySelectorAll('.resident-form-page details').length",
        ),
        0,
        "No collapsed required fields",
      );
      assert.ok(
        await evaluate(
          "(() => { const ids = Array.from(document.querySelectorAll('[id]')).map(el => el.id); return new Set(ids).size === ids.length; })()",
        ),
        "No duplicate IDs",
      );
      assert.ok(
        await evaluate(
          "document.querySelector('.person-field--purok').closest('section').textContent.includes('Residency information')",
        ),
      );
      if (editing)
        assert.equal(
          await evaluate(
            "document.querySelector('.person-field--purok select').selectedOptions[0].textContent",
          ),
          "Synthetic Purok",
          "Stored Purok is displayed without substitution",
        );
      const screenshot = async (suffix) => {
        const shot = await command("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        });
        await writeFile(
          resolve(evidence, `${mode}-${width}-${suffix}.png`),
          Buffer.from(shot.data, "base64"),
        );
      };
      await screenshot("top");
      await evaluate(
        "Array.from(document.querySelectorAll('.resident-form-navigation button')).find(el => el.textContent === 'Household and family').focus()",
      );
      await command("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        text: "\r",
      });
      await command("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
      });
      await eventually(
        () =>
          evaluate(
            "document.activeElement.matches('h3') && document.activeElement.textContent === 'Household and family'",
          ),
        "Keyboard form section jump",
      );
      assert.ok(
        await evaluate(
          "(() => { const heading = document.activeElement.getBoundingClientRect(); return heading.top >= 0 && heading.bottom <= innerHeight; })()",
        ),
        "Section heading scrolled into view",
      );
      await screenshot("household");
      await evaluate(
        "document.querySelector('.profile-form-actions').scrollIntoView({block:'end'})",
      );
      assert.ok(
        await evaluate(
          "getComputedStyle(document.querySelector('.profile-form-actions')).position === 'static'",
        ),
        "Actions cannot overlay fields",
      );
      await eventually(
        () =>
          evaluate(
            "Array.from(document.querySelectorAll('.profile-form-actions button')).every(el => { const r = el.getBoundingClientRect(); return r.top >= -1 && r.bottom <= innerHeight + 1; })",
          ),
        "Save and Cancel reachable",
      );
      await screenshot("actions");
      await command("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
      await command("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
      await eventually(
        () => evaluate("!document.querySelector('.resident-form-page')"),
        "Clean Escape close",
      );
      await eventually(
        () =>
          evaluate(
            `document.activeElement?.textContent.trim() === ${JSON.stringify(trigger)}`,
          ),
        "Focus returns to record action",
      );
      console.log(
        `PASS: ${mode} ${width}px, sections/fields, native dialog focus/Escape, visible actions, no overflow`,
      );
    }
  }
  archived = true;
  await command("Page.navigate", { url: `${origin}/residents/${id}` });
  await eventually(
    () =>
      evaluate(
        "!!document.querySelector('.resident-profile-status.is-archived')",
      ),
    "archive status",
  );
  assert.ok(
    await evaluate(
      "Array.from(document.querySelectorAll('.resident-profile-actions button')).some(el => el.textContent === 'Restore resident')",
    ),
  );
  const shot = await command("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
  });
  await writeFile(
    resolve(evidence, "archived-320.png"),
    Buffer.from(shot.data, "base64"),
  );
  console.log(
    "PASS: archived record and accessible Restore; synthetic API responses only",
  );
  await command("Page.navigate", { url: `${origin}/residents` });
  await eventually(
    () =>
      evaluate(
        "Array.from(document.querySelectorAll('button')).some(el => el.textContent.trim() === 'Add resident')",
      ),
    "Registration entry",
  );
  await evaluate(
    "Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === 'Add resident').click()",
  );
  await eventually(
    () => evaluate("!!document.querySelector('.resident-form-page[open]')"),
    "Registration form",
  );
  await evaluate(
    "document.querySelector('.profile-form-actions button:not(.secondary)').click()",
  );
  assert.ok(
    await evaluate(
      "document.activeElement.closest('.person-field--firstName') !== null",
    ),
    "Native required validation reaches the field",
  );
  assert.equal(residentWriteAttempts, 0, "Invalid form sends no mutation");
  const fill = async (selector, value, select = false) => {
    await evaluate(
      `(() => { const input = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(${select ? "HTMLSelectElement" : "HTMLInputElement"}.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event(${JSON.stringify(select ? "change" : "input")}, {bubbles:true})); })()`,
    );
  };
  await fill(".person-field--firstName input", "Synthetic");
  await fill(".person-field--surname input", "Browser Save");
  await fill('[aria-label="Birth month"]', "01", true);
  await fill('[aria-label="Birth day"]', "01", true);
  await fill('[aria-label="Birth year"]', "2000");
  await evaluate(
    "document.querySelector('.profile-form-actions button:not(.secondary)').click()",
  );
  await eventually(
    () =>
      evaluate("!!document.querySelector('.resident-form-page [role=alert]')"),
    "Failed save announced",
  );
  assert.ok(
    await evaluate(
      "document.querySelector('.person-field--firstName input').value === 'Synthetic' && document.querySelector('[aria-label=\"Birth year\"]').value === '2000'",
    ),
    "Failed save preserves draft",
  );
  assert.equal(residentWriteAttempts, 1, "No automatic retry");

  await eventually(
    () => evaluate(
      "document.body.textContent.includes('Registration requires review')"
    ),
    "Unconfirmed registration recovery warning",
  );

  assert.ok(
    await evaluate(
      "Array.from(document.querySelectorAll('.resident-form-page a')).some(el => el.textContent.includes('Review resident directory') && el.getAttribute('href') === '/residents')"
    ),
    "Recovery provides a resident directory review link",
  );

  await evaluate(
    "document.querySelector('.resident-form-page form').requestSubmit()"
  );

  await new Promise(done => setTimeout(done, 500));

  assert.equal(
    residentWriteAttempts,
    1,
    "Unconfirmed registration blocks another mutation",
  );

  assert.ok(
    await evaluate(
      "!!document.querySelector('.resident-form-page[open]') && document.querySelector('.person-field--firstName input').value === 'Synthetic'"
    ),
    "Recovery lock preserves the registration draft",
  );

  console.log(
    "PASS: uncertain save warning, review link, draft preservation and duplicate submission protection",
  );

  // Reconcile against the isolated synthetic directory.
  // The fixture's first write returned 503 without creating a record.
  assert.equal(createdResident, undefined);

  await command("Page.navigate", { url: `${origin}/residents` });

  await eventually(
    () => evaluate(
      "!document.querySelector('.resident-form-page[open]') && Array.from(document.querySelectorAll('button')).some(el => el.textContent.trim() === 'Add resident')"
    ),
    "Return to resident directory for reconciliation",
  );

  const reconciliation = await evaluate(
    "(async () => { const response = await fetch('/api/v1/residents/?is_archived=false', {cache:'no-store'}); return {status:response.status, data:await response.json()}; })()"
  );

  assert.equal(reconciliation.status, 200);
  assert.ok(Array.isArray(reconciliation.data.results));

  assert.ok(
    !reconciliation.data.results.some(
      record => record.given_name === "Synthetic" &&
        record.family_name === "Browser Save"
    ),
    "Synthetic directory confirms no matching registration",
  );

  assert.equal(residentWriteAttempts, 1);

  await evaluate(
    "Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === 'Add resident').click()"
  );

  await eventually(
    () => evaluate("!!document.querySelector('.resident-form-page[open]')"),
    "New registration after directory reconciliation",
  );

  await fill(".person-field--firstName input", "Synthetic");
  await fill(".person-field--surname input", "Browser Save");
  await fill('[aria-label="Birth month"]', "01", true);
  await fill('[aria-label="Birth day"]', "01", true);
  await fill('[aria-label="Birth year"]', "2000");

  await evaluate(
    "document.querySelector('.profile-form-actions button:not(.secondary)').click()",
  );

  await eventually(
    () =>
      evaluate(
        "!document.querySelector('.resident-form-page') && document.body.textContent.includes('RS-SYNTHETIC-NEW')",
      ),
    "Server-confirmed synthetic save",
  );
  assert.equal(residentWriteAttempts, 2);
  console.log(
    "PASS: native required validation, failed save/draft preservation, duplicate submission protection, directory reconciliation and server-confirmed registration; isolated synthetic server only",
  );
} finally {
  socket?.close();
  child.kill();
  await new Promise((done) => server.close(done));
}
