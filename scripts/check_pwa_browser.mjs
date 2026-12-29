import { checkMobileField } from "./mobile_field_browser_checks.mjs";
/** Real Edge/Chromium shell checks with synthetic API responses and isolated storage.
 * Run --icons-only to rasterize the existing SVG branding before the first build.
 */
import assert from "node:assert/strict";
import { checkOfflineGeographicMap } from "./offline_geographic_browser_checks.mjs";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  propertyFixture,
  propertyIds,
  simulatedBoundary,
} from "./property_browser_fixtures.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const iconsOnly = process.argv.includes("--icons-only");
const responsive = process.argv.includes("--responsive");
const offlineRecords = process.argv.includes("--offline-records");
const fieldMode = process.argv.includes("--mobile-field");
const propertyMode = process.argv.includes("--properties") || fieldMode;
let propertyWrites = 0;
let sessionRevoked = false;
let offlineUploadConflicts = 0;
const offlineUploadOperations = [];
let readinessUnavailable = false;
const syntheticHousehold = "00000000-0000-4000-8000-000000000001";
const syntheticOverview = {
  as_of: "2026-11-30",
  registered_persons: 23,
  verified_residents: 8,
  active_households: 7,
  housing_units: 6,
  occupied_units: 4,
  mapped_units: null,
  age_groups: {},
  residency: {},
  sex: {},
  data_quality: {},
  household_sizes: {},
  water_sources: {},
  sanitation: {},
};
const browser =
  process.env.BIMS_TEST_BROWSER ||
  [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ].find(existsSync);
if (!browser)
  throw new Error(
    "Set BIMS_TEST_BROWSER to an installed Edge/Chromium executable.",
  );
const profile = resolve(root, `.local/pwa-browser-${Date.now()}`);
await mkdir(profile, { recursive: true });
let revision = false;
const directory = resolve(root, "frontend/dist");
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".geojson": "application/geo+json",
};
const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(
      new URL(request.url, "http://localhost").pathname,
    );
    response.setHeader("Cache-Control", "no-store");
    if (propertyMode && path === "/maps/simulated-browser-boundary.geojson") {
      response.writeHead(200, { "Content-Type": "application/geo+json" });
      response.end(JSON.stringify(simulatedBoundary));
      return;
    }
    if (path.startsWith("/api/")) {
      if (propertyMode) {
        if (request.method !== "GET") propertyWrites++;
        response.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "private, no-store",
        });
        response.end(
          JSON.stringify(
            propertyFixture(
              path,
              new URL(request.url, "http://localhost").searchParams,
            ),
          ),
        );
        return;
      }
      if (responsive || offlineRecords) {
        if (offlineRecords && path === "/api/v1/readiness/") {
          response.writeHead(readinessUnavailable ? 503 : 200, { "Content-Type": "application/json", "Cache-Control": "private, no-store" });
          response.end(JSON.stringify({ status: readinessUnavailable ? "unavailable" : "ready" }));
          return;
        }
        if (offlineRecords && path === "/api/v1/housing-locations/" && request.method === "POST") {
          const chunks = [];
          for await (const chunk of request) chunks.push(chunk);
          const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          offlineUploadOperations.push([payload.operation_id, payload.expected_location]);
          offlineUploadConflicts++;
          const code = offlineUploadConflicts === 1 ? 409 : offlineUploadConflicts === 2 ? 503 : 201;
          response.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "private, no-store" });
          response.end(JSON.stringify(code === 409 ? { detail: "Synthetic revision conflict" } : code === 503 ? { detail: "Synthetic transient database failure" } : { id: "00000000-0000-4000-8000-000000000005" }));
          return;
        }
        if (offlineRecords && path === "/api/v1/housing-locations/current/") {
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "private, no-store" });
          response.end(JSON.stringify({ count: 1, results: [{ id: "00000000-0000-4000-8000-000000000006", housing_unit: "00000000-0000-4000-8000-000000000004", geometry: { type: "Point", coordinates: [124.5, 12.5] }, source: "Synthetic current point", verification_status: "unverified" }] }));
          return;
        }
        if (sessionRevoked && path === "/api/v1/session/") {
          response.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "private, no-store" });
          response.end(JSON.stringify({ detail: "Synthetic revoked staff session" }));
          return;
        }
        const results =
          path === "/api/v1/audit/events/"
            ? [{ id: "00000000-0000-4000-8000-000000000005", occurred_at: "2026-12-10T00:00:00Z", actor: 1, actor_username: "synthetic-staff", action: "households.household.update", target_type: "households.household", target_id: syntheticHousehold }]
            : path === "/api/v1/households/"
            ? [
                {
                  id: syntheticHousehold,
                  reference: "HH-SYNTHETIC",
                  label:
                    "Synthetic household with a longer label for narrow screens",
                  is_active: true,
                  active_member_count: 0,
                  water_source: null,
                  sanitation_type: null,
                  established_on: null,
                  address_text: "",
                  purok_sitio: "",
                },
              ]
            : path === "/api/v1/residents/"
              ? [{ id: "00000000-0000-4000-8000-000000000003", reference: "RS-SYNTHETIC", given_name: "Synthetic", family_name: "Resident", purok: "Synthetic Purok", verification_status: "verified", created_at: "2026-12-04" }]
            : path === "/api/v1/housing-units/"
              ? [{ id: "00000000-0000-4000-8000-000000000004", reference: "HU-SYNTHETIC", label: "Synthetic house", is_active: true }]
            : path === "/api/v1/families/"
              ? [
                  {
                    id: "00000000-0000-4000-8000-000000000002",
                    household: syntheticHousehold,
                    label: "Synthetic family with a longer name",
                    is_active: true,
                  },
                ]
              : [];
        const data =
          path === "/api/v1/session/"
            ? {
                username: "synthetic-responsive-check",
                display_name: "Synthetic staff",
                health_only: false,
                managed: false,
                password_change_required: false,
                role: null,
                authorization_revision: null,
              }
            : path === "/api/v1/overview/"
              ? syntheticOverview
              : path === "/api/v1/housing-units/00000000-0000-4000-8000-000000000004/"
                ? { id: "00000000-0000-4000-8000-000000000004", reference: "HU-SYNTHETIC", label: "Synthetic house", house_number: "S-4", address_text: "Synthetic test address", purok_sitio: "", property_type: "RENTAL_PROPERTY", is_active: true }
              : path === "/api/v1/gis/config/"
                ? {
                    center: [0, 0],
                    zoom: 1,
                    gis_enabled: false,
                    can_edit: false,
                    can_number_houses: false,
                    default_provider: "street",
                    boundary_url: "/maps/payahan.geojson",
                    providers: [
                      {
                        id: "street",
                        label: "Synthetic layer",
                        url: null,
                        attribution: "Synthetic test",
                        licence: "https://example.test",
                        offline: true,
                        max_native_zoom: 1,
                      },
                    ],
                  }
                : {
                    results,
                    count: results.length,
                    next: null,
                    previous: null,
                  };
        response.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "private, no-store",
        });
        response.end(JSON.stringify(data));
        return;
      }
      response.writeHead(path === "/api/v1/session/" ? 403 : 200, {
        "Content-Type": "application/json",
      });
      response.end(
        JSON.stringify({
          detail: "Synthetic PWA browser check; no real records",
        }),
      );
      return;
    }
    let file = resolve(directory, `.${path === "/" ? "/index.html" : path}`);
    if (!file.startsWith(directory + sep)) throw new Error("Invalid path");
    if (!extname(file)) file = resolve(directory, "index.html");
    let content = await readFile(file);
    if (path === "/sw.js" && revision)
      content = Buffer.from(
        content
          .toString()
          .replace(
            /bims-shell-[a-f0-9]{20}/g,
            "bims-shell-browser-update-check",
          ),
      );
    response.writeHead(200, {
      "Content-Type": mime[extname(file)] || "application/octet-stream",
    });
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end("Not found");
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const processHandle = spawn(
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
  { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
);
let errors = "";
processHandle.on("error", (error) => {
  errors = error.message;
});
processHandle.stderr.on("data", (data) => {
  errors = (errors + data).slice(-2000);
});
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
async function eventually(check, description) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error(`Timed out: ${description}. Browser: ${errors}`);
}
let socket;
try {
  const port = await eventually(async () => {
    try {
      return Number(
        (await readFile(resolve(profile, "DevToolsActivePort"), "utf8")).split(
          "\n",
        )[0],
      );
    } catch {
      return false;
    }
  }, "browser debugging port");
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
    if (!message.id) return;
    const handler = pending.get(message.id);
    if (!handler) return;
    pending.delete(message.id);
    if (message.error) handler.reject(new Error(JSON.stringify(message.error)));
    else handler.resolve(message.result);
  });
  function command(method, params = {}) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Browser command timed out: ${method}`));
      }, 15000);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timeout);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails)
      throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  await command("Page.enable");
  if (iconsOnly) {
    const svg = await readFile(
      resolve(root, "frontend/public/barangay-logo.svg"),
      "utf8",
    );
    for (const size of [192, 512]) {
      const png = await evaluate(`(async () => {
        const image = new Image();
        image.src = ${JSON.stringify(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`)};
        await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = ${size};
        const ctx = canvas.getContext('2d'); ctx.fillStyle = '#f3f7f6'; ctx.fillRect(0, 0, ${size}, ${size});
        ctx.drawImage(image, ${size * 0.06}, ${size * 0.06}, ${size * 0.88}, ${size * 0.88});
        return canvas.toDataURL('image/png').split(',')[1];
      })()`);
      await mkdir(resolve(root, "frontend/public/icons"), { recursive: true });
      await writeFile(
        resolve(root, `frontend/public/icons/bims-${size}.png`),
        Buffer.from(png, "base64"),
      );
    }
    console.log(
      "PASS: 192/512 PNG icons rendered from the existing BIMS SVG; no new emblem.",
    );
  } else if (fieldMode) {
    await checkMobileField({command,evaluate,eventually,origin,root,propertyWrites:() => propertyWrites});
  } else if (propertyMode) {
    await command("Page.addScriptToEvaluateOnNewDocument", {
      source: `Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition: (ok, fail) => { window.__positionRequests = (window.__positionRequests || 0) + 1;
        if (window.__positionDenied) fail({ code: 1 }); else ok({ coords: { latitude: 0, longitude: 0, accuracy: 25 } }); }
    } });`,
    });
    for (const width of [320, 375, 390, 768, 1024, 1280, 1440]) {
      await command("Emulation.setDeviceMetricsOverride", {
        width,
        height: 950,
        deviceScaleFactor: 1,
        mobile: width < 760,
      });
      await command("Page.navigate", { url: `${origin}/gis/properties` });
      await eventually(
        () =>
          evaluate(
            "!!document.querySelector('.property-directory button') && document.body.textContent.includes('Property directory (3)')",
          ),
        "database property directory",
      );
      await eventually(
        () => evaluate("!!document.querySelector('.property-cluster')"),
        "clustered property markers",
      );
      assert.equal(
        await evaluate("window.__positionRequests || 0"),
        0,
        "no automatic device-location request",
      );
      const metric = (label) =>
        evaluate(
          `Array.from(document.querySelectorAll('.property-metrics > div')).find(el => el.querySelector('span').textContent === ${JSON.stringify(label)}).querySelector('strong').textContent`,
        );
      assert.equal(await metric("Physical properties"), "3");
      assert.equal(await metric("Mapped properties"), "2");
      assert.equal(await metric("Linked households"), "2");
      assert.equal(await metric("Without household links"), "2");
      await eventually(
        () =>
          evaluate(
            "document.querySelector('[aria-label=\"Database property coverage\"]')?.textContent.includes('2 of 3 physical properties mapped')",
          ),
        "protected database coverage summary",
      );
      assert.ok(
        await evaluate(`document.documentElement.scrollWidth <= ${width} + 1`),
        `property explorer fits ${width}px`,
      );
      if (width === 1280) {
        await evaluate("document.querySelector('.gis-command-header').scrollIntoView()");
        await evaluate("new Promise(done => setTimeout(done, 400))");
        const shot = await command("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        await writeFile(resolve(root, ".local/gis-desktop-1280.png"), Buffer.from(shot.data, "base64"));
      }
      if (width >= 1280) {
        const selectedLayout = await evaluate(`(() => {
          const bounds = selector => {
            const element = document.querySelector(selector);
            const rect = element.getBoundingClientRect();
            return { left: rect.left, right: rect.right, top: rect.top,
              bottom: rect.bottom, width: rect.width, height: rect.height,
              display: getComputedStyle(element).display };
          };
          return { viewport: innerWidth,
            columns: getComputedStyle(document.querySelector('.gis-working-grid')).gridTemplateColumns,
            map: bounds('.property-map-workspace'),
            directory: bounds('.property-directory'),
            details: bounds('[aria-label="Selected physical property"]') };
        })()`);
        console.log('PROPERTY_UNSELECTED_LAYOUT', JSON.stringify(selectedLayout));
        await writeFile(resolve(root, `.local/property-unselected-layout-${width}.json`),
          JSON.stringify(selectedLayout, null, 2));
        assert.ok(
          await evaluate(`(() => {
            const map = document.querySelector(
              '.property-map-workspace'
            ).getBoundingClientRect();

            const directory = document.querySelector(
              '.property-directory'
            ).getBoundingClientRect();

            const detail = document.querySelector(
              '[aria-label="Selected physical property"]'
            );

            const grid = document.querySelector(
              '.gis-working-grid'
            ).getBoundingClientRect();

            return (
              getComputedStyle(detail).display === 'none' &&
              directory.right <= map.left + 2 &&
              map.width > directory.width &&
              Math.abs(grid.right - map.right) <= 3
            );
          })()`),
          "unselected desktop property map expands beside directory",
        );
      }
      const paths = await evaluate(
        "document.querySelectorAll('.property-map-workspace svg path').length",
      );
      await evaluate(
        "Array.from(document.querySelectorAll('label')).find(el => el.textContent.includes('Shade outside displayed boundary')).querySelector('input').click()",
      );
      await eventually(
        () =>
          evaluate(
            `document.querySelectorAll('.property-map-workspace svg path').length > ${paths}`,
          ),
        "outside-area shading",
      );
      await evaluate(
        `Array.from(document.querySelectorAll('.property-directory button')).find(el => el.textContent.includes('HU-SYNTHETIC-1')).click()`,
      );
      await eventually(
        () =>
          evaluate(
            "document.body.textContent.includes('2 distinct current members.')",
          ),
        "authorized property member details",
      );
      await eventually(
        () =>
          evaluate(
            "document.querySelector('[aria-label=\"Property location history\"]')?.textContent.includes('Synthetic older survey')",
          ),
        "protected property revision history",
      );
      if (width >= 1280) {
        const measured = await evaluate(`(() => {
          const bounds = selector => {
            const el = document.querySelector(selector), r = el.getBoundingClientRect();
            return { left:r.left, right:r.right, top:r.top, bottom:r.bottom,
              width:r.width, height:r.height, display:getComputedStyle(el).display };
          };
          return { viewport:innerWidth, map:bounds('.property-map-workspace'),
            directory:bounds('.property-directory'),
            details:bounds('[aria-label="Selected physical property"]') };
        })()`);
        console.log('PROPERTY_SELECTED_LAYOUT', JSON.stringify(measured));
        await writeFile(resolve(root, `.local/property-selected-layout-${width}.json`), JSON.stringify(measured, null, 2));
        assert.ok(
          await evaluate(`(() => {
            const map = document.querySelector(
              '.property-map-workspace'
            ).getBoundingClientRect();

            const directory = document.querySelector(
              '.property-directory'
            ).getBoundingClientRect();

            const detailElement = document.querySelector(
              '[aria-label="Selected physical property"]'
            );

            const detail = detailElement.getBoundingClientRect();

            return (
              getComputedStyle(detailElement).display !== 'none' &&
              directory.right <= map.left + 2 &&
              (${width} >= 1440
                ? detail.left >= map.right - 2
                : detail.top >= map.bottom - 2 &&
                  detail.left <= directory.left && detail.right >= map.right - 2) &&
              detail.width > 0 &&
              map.width > directory.width
            );
          })()`),
          `selected property details use the approved ${width >= 1440 ? 'side column' : 'row below the map'} at ${width}px: ${JSON.stringify(measured)}`,
        );
      }
      if (width === 1280) {
        await evaluate("document.querySelector('.gis-command-header').scrollIntoView()");
        await delay(350);
        const shot = await command("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        await writeFile(resolve(root, ".local/gis-desktop-1280.png"), Buffer.from(shot.data, "base64"));
      }
      assert.ok(
        await evaluate(
          "document.body.textContent.includes('2 active family groups')",
        ),
      );
      assert.ok(
        await evaluate(
          "!!document.querySelector('a[href^=\"/families?family=family-\"]')",
        ),
        "map family links to its registry record",
      );
      // These fixture points remain within the 48px grouping radius at zoom 18.
      // Selection highlights the group; it does not disable grouping.
      assert.ok(await evaluate("!!document.querySelector('.property-cluster.is-selected')"),
        "selected property remains highlighted in its nearby group");
      await evaluate("document.querySelector('.property-cluster').click()");
      await eventually(() => evaluate(
        "document.querySelector('[aria-label=\"Nearby properties\"]')?.querySelectorAll('button').length === 2"
      ), "nearby group exposes both properties");
      await evaluate("Array.from(document.querySelectorAll('[aria-label=\"Nearby properties\"] button')).find(el => el.textContent.includes('Synthetic property 2')).click()");
      await eventually(() => evaluate(
        `!!document.querySelector('a[href="/housing/${propertyIds[1]}"]')`
      ), "cluster member selects its physical property");
      await evaluate("document.querySelector('.map-display-options summary').click(); Array.from(document.querySelectorAll('label')).find(el => el.textContent.includes('Group nearby markers')).querySelector('input').click()");
      await eventually(
        () =>
          evaluate(
            "!!document.querySelector('.property-marker[title^=\"HU-SYNTHETIC-2\"]')",
          ),
        "individual property marker",
      );
      await evaluate(
        "document.querySelector('.property-marker[title^=\"HU-SYNTHETIC-2\"]').click()",
      );
      await eventually(
        () =>
          evaluate(
            `!!document.querySelector('a[href="/housing/${propertyIds[1]}"]')`,
          ),
        "marker-to-property navigation",
      );
      assert.ok(
        await evaluate(
          "document.body.textContent.includes('does not establish physical vacancy')",
        ),
      );
      await evaluate(
        "const el = Array.from(document.querySelectorAll('label')).find(el => el.textContent.startsWith('Property classification')).querySelector('select'); el.value = 'OTHER'; el.dispatchEvent(new Event('change', { bubbles: true }))",
      );
      await eventually(
        () =>
          evaluate(
            "document.body.textContent.includes('Property directory (1)')",
          ),
        "classification filter",
      );
      assert.equal(
        await metric("Physical properties"),
        "3",
        "filters do not change all-property denominator",
      );
      await evaluate(
        "Array.from(document.querySelectorAll('button')).find(el => el.textContent.includes('My position (view only)')).click()",
      );
      await eventually(
        () =>
          evaluate(
            "document.body.textContent.includes('View only; no property coordinates were saved.')",
          ),
        "view-only device position",
      );
      await evaluate(
        "window.__positionDenied = true; Array.from(document.querySelectorAll('button')).find(el => el.textContent.includes('My position (view only)')).click()",
      );
      await eventually(
        () =>
          evaluate(
            "document.body.textContent.includes('Location permission was denied.')",
          ),
        "device permission failure",
      );
      assert.equal(
        propertyWrites,
        0,
        "property explorer must not write coordinates without an explicit save",
      );
      if (width === 390) {
        await evaluate(
          "Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === 'Update Location').click()",
        );
        await evaluate(
          "const input = Array.from(document.querySelectorAll('label')).find(el => el.textContent.includes('Location source')).querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Synthetic browser capture'); input.dispatchEvent(new Event('input', { bubbles: true }))",
        );
        await eventually(
          () =>
            evaluate(
              "!Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === 'Save unverified location').disabled",
            ),
          "manual property save enabled after source and point",
        );
        await evaluate(
          "Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === 'Save unverified location').click()",
        );
        await eventually(
          () =>
            evaluate(
              "document.body.textContent.includes('Property location saved. Verification is still required.')",
            ),
          "manual property correction response",
        );
        assert.equal(
          propertyWrites,
          1,
          "one explicit property correction write",
        );
        propertyWrites = 0;
        const screenshot = await command("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        });
        await writeFile(
          resolve(root, ".local/phase4-properties-390.png"),
          Buffer.from(screenshot.data, "base64"),
        );
        await evaluate(
          "const typeControl = Array.from(document.querySelectorAll('label')).find(el => el.textContent.startsWith('Property classification')).querySelector('select'); typeControl.value = 'all'; typeControl.dispatchEvent(new Event('change', { bubbles: true }))",
        );
        await eventually(
          () =>
            evaluate(
              "document.body.textContent.includes('Property directory (3)')",
            ),
          "restored directory",
        );
        await evaluate(
          "Array.from(document.querySelectorAll('.property-directory button')).find(el => el.textContent.includes('HU-SYNTHETIC-1')).click()",
        );
        await eventually(
          () =>
            evaluate(
              "document.body.textContent.includes('2 distinct current members.')",
            ),
          "restored shared-property details",
        );
        await evaluate(
          "Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === 'Fit to barangay').click(); document.querySelector('.property-map-workspace').scrollIntoView({ block: 'center' })",
        );
        await eventually(
          () =>
            evaluate(
              "(() => { const markers = [...document.querySelectorAll('.property-marker')].map(el => el.getBoundingClientRect()); return markers.length === 2 && Math.hypot(markers[0].x - markers[1].x, markers[0].y - markers[1].y) < 2; })()",
            ),
          "boundary fit brings nearby synthetic points together",
        );
        await delay(350);
        const mapScreenshot = await command("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        });
        await writeFile(
          resolve(root, ".local/phase4-map-390.png"),
          Buffer.from(mapScreenshot.data, "base64"),
        );
        await evaluate(
          "document.querySelector('.property-map-workspace').requestFullscreen = undefined; Array.from(document.querySelectorAll('button')).find(el => el.textContent === 'Fullscreen').click()",
        );
        await eventually(
          () =>
            evaluate(
              "document.body.textContent.includes('Fullscreen is unavailable in this browser.')",
            ),
          "fullscreen fallback",
        );
      }
    }
    console.log(
      "PASS: property explorer at seven widths, distinct/shared/unlinked counts, clustering, shading, marker selection, authorized details, classification filters and view-only/denied device positioning; one explicit synthetic correction write, no automatic record writes.",
    );
  } else if (offlineRecords) {
    await command("Network.enable");
    await command("Page.navigate", { url: `${origin}/field` });
    await eventually(
      () => evaluate("!!document.querySelector('[aria-label=\"Offline records\"]')"),
      "offline preparation panel",
    );
    await evaluate(`(() => {
      const form = document.querySelector('[aria-label="Offline records"] form');
      form.querySelector('input[type=checkbox]').click();
      const pin = form.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '12345678');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      form.querySelector('button[type=submit]').click();
    })()`);
    await eventually(
      () => evaluate("document.body.textContent.includes('Offline copy saved: 1 residents, 1 households and 1 housing units')"),
      "encrypted offline copy saved",
    );
    assert.equal(await evaluate(`new Promise((done) => {
      const request = indexedDB.open('bims-offline-vault');
      request.onsuccess = () => {
        const get = request.result.transaction('snapshots').objectStore('snapshots').get('staff-registry');
        get.onsuccess = () => done(JSON.stringify(get.result).includes('Synthetic Resident'));
      };
    })`), false, "IndexedDB must not contain plaintext registry names");
    await evaluate("navigator.serviceWorker.ready.then(() => true)");
    await eventually(() => evaluate("!!navigator.serviceWorker.controller"), "offline shell controller");
    await command("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await command("Page.navigate", { url: `${origin}/field` });
    await eventually(() => evaluate("document.body.textContent.includes('Offline staff records')"), "offline PIN screen");
    assert.equal(await evaluate("document.body.textContent.includes('Synthetic Resident')"), false);
    await evaluate(`(() => {
      const form = Array.from(document.querySelectorAll('form')).find(el => el.textContent.includes('Offline app PIN'));
      const pin = form.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '87654321');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      form.querySelector('button').click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('PIN is incorrect')"), "wrong PIN denied");
    assert.equal(await evaluate("document.body.textContent.includes('Synthetic Resident')"), false);
    await evaluate(`(() => {
      const form = Array.from(document.querySelectorAll('form')).find(el => el.textContent.includes('Offline app PIN'));
      const pin = form.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '12345678');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      form.querySelector('button').click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('Synthetic Resident')"), "PIN-unlocked resident list");
    assert.ok(await evaluate("document.body.textContent.includes('Synthetic household with a longer label')"));
    await evaluate(`(() => {
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
        getCurrentPosition: success => success({ coords: { latitude: 12.345679, longitude: 124.123457, accuracy: 8.5 } })
      } });
      Array.from(document.querySelectorAll('[aria-label="Offline house location"] button')).find(el => el.textContent.includes('Propose one device position')).click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('Device estimate proposed') && Array.from(document.querySelectorAll('[aria-label=\"Offline house location\"] input')).some(el => el.value === '8.50')"), "offline GPS draft with reported accuracy");

    await checkOfflineGeographicMap({
      command,
      evaluate,
      eventually,
      origin,
      capture: async (width) => {
        if (width !== 390) return;
        await evaluate("document.querySelector('[aria-label=\"Offline geographic map\"]').scrollIntoView()");
        const shot = await command("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        await writeFile(resolve(root, ".local/gis-mobile-geotagging-390.png"), Buffer.from(shot.data, "base64"));
        const clip = await evaluate("(() => { const r = document.querySelector('[aria-label=\"Offline house location\"]').getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height, scale: 1 }; })()");
        const fieldShot = await command("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip });
        await writeFile(resolve(root, ".local/gis-mobile-field-workspace-390.png"), Buffer.from(fieldShot.data, "base64"));
      },
    });

    await evaluate(`(() => {
      const form = document.querySelector('[aria-label="Offline house location"] form');
      const set = (selector, value) => { const el = form.querySelector(selector); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
      const unit = form.querySelector('select'); unit.value = '00000000-0000-4000-8000-000000000004'; unit.dispatchEvent(new Event('change', { bubbles: true }));
      set('input[type=number][min="-90"]', '12.345678');
      set('input[type=number][min="-180"]', '124.123456');
      set('input[maxlength="200"]', 'Synthetic field capture');
      set('input[type=password]', '12345678');
      Array.from(form.querySelectorAll('button')).find(el => el.textContent.includes('Queue encrypted location')).click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('Encrypted house location queued')"), "encrypted offline location queued");
    assert.equal(await evaluate(`new Promise((done) => {
      const request = indexedDB.open('bims-offline-vault');
      request.onsuccess = () => {
        const get = request.result.transaction('snapshots').objectStore('snapshots').get('staff-registry');
        get.onsuccess = () => done(JSON.stringify(get.result).includes('124.123456'));
      };
    })`), false, "queued coordinates must stay encrypted");
    await evaluate(`(() => {
      const form = document.querySelector('[aria-label="Offline house location"] form');
      const pin = form.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '12345678');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      Array.from(form.querySelectorAll('button')).find(el => el.textContent.includes('Queue encrypted location')).click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('2 location(s) awaiting upload.')"), "second encrypted command queued");
    await command("Page.navigate", { url: `${origin}/field` });
    await eventually(() => evaluate("document.body.textContent.includes('Offline staff records')"), "offline queue survives app restart");
    await evaluate(`(() => {
      const form = Array.from(document.querySelectorAll('form')).find(el => el.textContent.includes('Offline app PIN'));
      const pin = form.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '12345678');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      form.querySelector('button').click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('2 location(s) awaiting upload.')"), "durable encrypted queue restored after restart");
    await command("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await command("Page.navigate", { url: `${origin}/field` });
    await eventually(() => evaluate("!!document.querySelector('[aria-label=\"Location sync\"]')"), "location sync panel");
    await evaluate(`(() => {
      const form = document.querySelector('[aria-label="Offline records"] form');
      form.querySelector('input[type=checkbox]').click();
      const pin = form.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '12345678');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      form.querySelector('button[type=submit]').click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('Review queued locations before replacing this offline copy.')"), "pending command prevents copy replacement");
    await evaluate(`(() => {
      const panel = document.querySelector('[aria-label="Location sync"]');
      const pin = panel.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '12345678');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      Array.from(panel.querySelectorAll('button')).find(el => el.textContent.includes('Review queued locations')).click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('Synthetic field capture')"), "queued location reviewed");
    readinessUnavailable = true;
    await evaluate("Array.from(document.querySelectorAll('[aria-label=\"Location sync\"] button')).find(el => el.textContent.includes('Check database')).click()");
    await eventually(() => evaluate("document.body.textContent.includes('Database connection: unavailable') && Array.from(document.querySelectorAll('[aria-label=\"Location sync\"] button')).find(el => el.textContent.includes('Upload location')).disabled"), "unavailable database disables upload");
    assert.equal(offlineUploadConflicts, 0, "unavailable database must not receive a queued upload");
    readinessUnavailable = false;
    await evaluate("Array.from(document.querySelectorAll('[aria-label=\"Location sync\"] button')).find(el => el.textContent.includes('Check database')).click()");
    await eventually(() => evaluate("document.body.textContent.includes('Database connection: reachable')"), "database reachability restored");
    await evaluate("Array.from(document.querySelectorAll('[aria-label=\"Location sync\"] button')).find(el => el.textContent.includes('Upload eligible queued locations')).click()");
    await eventually(() => evaluate("document.body.textContent.includes('1 conflict(s)') && document.body.textContent.includes('Synthetic field capture') && document.body.textContent.includes('12.500000, 124.500000')"), "conflict compares protected current point and leaves location queued");
    assert.equal(offlineUploadConflicts, 1, "conflict blocks the second command for the same property");
    assert.equal(offlineUploadOperations[0][1], "00000000-0000-4000-8000-000000000006", "prepared current revision is retained for offline correction");
    assert.ok(await evaluate("Array.from(document.querySelectorAll('[aria-label=\"Location sync\"] button')).filter(el => el.textContent.includes('Retry up to 3 times')).every(el => el.disabled)"), "unresolved property conflicts cannot be retried");
    await command("Page.navigate", { url: `${origin}/field/sync` });
    await eventually(() => evaluate("!!document.querySelector('[aria-label=\"Location sync\"] input[type=password]')"), "reopened sync requires PIN");
    await evaluate(`(() => {
      const panel = document.querySelector('[aria-label="Location sync"]');
      const pin = panel.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '12345678');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      Array.from(panel.querySelectorAll('button')).find(el => el.textContent.includes('Review queued locations')).click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('Revision conflict') && document.body.textContent.includes('Blocked by unresolved property conflict')"), "encrypted property conflict survives reopening");
    assert.ok(await evaluate("Array.from(document.querySelectorAll('[aria-label=\"Location sync\"] button')).filter(el => el.textContent.includes('Upload location')).every(el => el.disabled)"), "restored conflict blocks the property without another write");
    await evaluate("Array.from(document.querySelectorAll('[aria-label=\"Location sync\"] button')).find(el => el.textContent.includes('Discard queued location')).click()");
    await eventually(() => evaluate("document.body.textContent.includes('Queued location discarded.') && document.body.textContent.includes('Pending synchronization: 1')"), "staff discard removes only the conflicting point");
    await eventually(() => evaluate("document.body.textContent.includes('Database connection: reachable')"), "reopened retry readiness");
    await evaluate("Array.from(document.querySelectorAll('[aria-label=\"Location sync\"] button')).find(el => el.textContent.includes('Retry up to 3 times while open')).click()");
    await eventually(() => evaluate("document.body.textContent.includes('Location uploaded after 2 attempt(s).') && document.body.textContent.includes('No queued locations.')"), "transient 503 retries the remaining operation before removing it");
    assert.deepEqual(offlineUploadOperations[1], offlineUploadOperations[2], "retry keeps the remaining operation ID and expected revision");
    assert.notEqual(offlineUploadOperations[0][0], offlineUploadOperations[1][0], "the discarded conflict is never uploaded again");
    assert.equal(offlineUploadOperations[1][1], "00000000-0000-4000-8000-000000000006", "discard does not rebase the remaining expected revision");
    assert.equal(offlineUploadConflicts, 3, "one conflict, one transient failure and one successful foreground retry");
    await command("Page.navigate", { url: `${origin}/field/sync` });
    await eventually(() => evaluate("!!document.querySelector('[aria-label=\"Location sync\"]') && document.body.textContent.includes('Location sync')"), "dedicated sync center route");
    sessionRevoked = true;
    await command("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await command("Page.navigate", { url: `${origin}/field` });
    await eventually(() => evaluate("!!document.querySelector('#username')"), "revoked session login");
    assert.equal(await evaluate(`new Promise((done) => {
      const request = indexedDB.open('bims-offline-vault');
      request.onsuccess = () => {
        const get = request.result.transaction('snapshots').objectStore('snapshots').get('staff-registry');
        get.onsuccess = () => done(get.result === undefined);
      };
    })`), true, "revocation must erase the local copy");
    sessionRevoked = false;
    await command("Page.navigate", { url: `${origin}/field` });
    await eventually(() => evaluate("!!document.querySelector('[aria-label=\"Offline records\"]')"), "second offline preparation panel");
    await evaluate(`(() => {
      const form = document.querySelector('[aria-label="Offline records"] form');
      form.querySelector('input[type=checkbox]').click();
      const pin = form.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '12345678');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      form.querySelector('button[type=submit]').click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('Offline copy saved: 1 residents, 1 households and 1 housing units')"), "second encrypted copy saved");
    await command("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await command("Page.navigate", { url: `${origin}/field` });
    await eventually(() => evaluate("document.body.textContent.includes('Offline staff records')"), "second offline PIN screen");
    for (let attempt = 1; attempt <= 5; attempt++) {
      await evaluate(`(() => {
        const form = Array.from(document.querySelectorAll('form')).find(el => el.textContent.includes('Offline app PIN'));
        const pin = form.querySelector('input[type=password]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '87654321');
        pin.dispatchEvent(new Event('input', { bubbles: true }));
        form.querySelector('button').click();
      })()`);
      if (attempt < 5)
        await eventually(() => evaluate("document.body.textContent.includes('PIN is incorrect') && !!document.querySelector('form input[type=password]') && document.querySelector('form input[type=password]').value === ''"), `wrong PIN attempt ${attempt} completed`);
    }
    await eventually(() => evaluate("document.body.textContent.includes('No current offline copy is available.') && !document.querySelector('form input[type=password]')"), "five failed PIN attempts erase the copy and remove the unlock form immediately");
    assert.equal(await evaluate(`new Promise((done) => {
      const request = indexedDB.open('bims-offline-vault');
      request.onsuccess = () => {
        const get = request.result.transaction('snapshots').objectStore('snapshots').get('staff-registry');
        get.onsuccess = () => done(get.result === undefined);
      };
    })`), true, "five failed PIN attempts must erase IndexedDB copy");
    await command("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await command("Page.navigate", { url: `${origin}/field` });
    await eventually(() => evaluate("!!document.querySelector('[aria-label=\"Offline records\"]')"), "third offline preparation panel");
    await evaluate(`(() => {
      const form = document.querySelector('[aria-label="Offline records"] form');
      form.querySelector('input[type=checkbox]').click();
      const pin = form.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '12345678');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      form.querySelector('button[type=submit]').click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('Offline copy saved: 1 residents, 1 households and 1 housing units')"), "third encrypted copy saved");
    await command("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await command("Page.navigate", { url: `${origin}/field` });
    await eventually(() => evaluate("document.body.textContent.includes('Offline staff records')"), "third offline PIN screen");
    await evaluate(`(() => {
      const form = Array.from(document.querySelectorAll('form')).find(el => el.textContent.includes('Offline app PIN'));
      const pin = form.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pin, '12345678');
      pin.dispatchEvent(new Event('input', { bubbles: true }));
      form.querySelector('button').click();
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('Synthetic Resident')"), "third PIN unlock");
    await evaluate(`(() => {
      const realNow = Date.now.bind(Date);
      Date.now = () => realNow() + 8 * 24 * 60 * 60 * 1000;
      document.dispatchEvent(new Event('visibilitychange'));
    })()`);
    await eventually(() => evaluate("document.body.textContent.includes('No current offline copy is available.') && !document.body.textContent.includes('Synthetic Resident') && !document.querySelector('form input[type=password]')"), "foreground expiry locks records and removes the unlock form");
    await eventually(() => evaluate(`new Promise((done) => {
      const request = indexedDB.open('bims-offline-vault');
      request.onsuccess = () => {
        const get = request.result.transaction('snapshots').objectStore('snapshots').get('staff-registry');
        get.onsuccess = () => done(get.result === undefined);
      };
    })`), "foreground expiry must finish erasing the local copy");
    console.log("PASS: encrypted offline queue and correction revision, bounded retry/conflict review, five-attempt PIN erasure, revocation and expiry purge.");
  } else if (responsive) {
    for (const width of [320, 375, 390, 768, 1024, 1280, 1440]) {
      await command("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile: width < 760,
      });
      for (const path of [
        "/",
        "/field",
        "/residents",
        "/households",
        "/families",
        "/housing",
        "/housing/00000000-0000-4000-8000-000000000004",
        "/reports",
        "/audit",
        "/settings",
        "/forms",
        "/forms/kp-24",
        "/gis",
        `/residents?household=${syntheticHousehold}`,
      ]) {
        await command("Page.navigate", { url: `${origin}${path}` });
        await eventually(
          () =>
            evaluate(
              `location.pathname === ${JSON.stringify(new URL(path, origin).pathname)} && !!document.querySelector('.content h1, .content form, .resident-form-page[open] form')`,
            ),
          `responsive route ${path}`,
        );
        await evaluate(
          "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))",
        );
        if (path.startsWith("/housing/")) {
          await eventually(() => evaluate("[...document.querySelectorAll('button')].some(button => button.textContent === 'Edit housing details')"), "saved housing editor available");
          await evaluate("[...document.querySelectorAll('button')].find(button => button.textContent === 'Edit housing details').click()");
          await eventually(() => evaluate("!!document.querySelector('.housing-details-editor textarea')"), "saved housing editor open");
          assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.housing-details-editor input, .housing-details-editor select, .housing-details-editor textarea')).filter(el => { const bounds = el.getBoundingClientRect(); return bounds.left < -1 || bounds.right > ${width} + 1; }).map(el => el.tagName)`), [], "housing editor controls fit viewport");
          if (width === 390) {
            const shot = await command("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
            await writeFile(resolve(root, ".local/housing-editor-390.png"), Buffer.from(shot.data, "base64"));
          }
        }
        if (path === "/audit") {
          await eventually(() => evaluate("document.body.textContent.includes('households.household.update')"), "audit event table available");
          assert.equal(await evaluate("document.querySelector('.audit-record-link')?.getAttribute('href')"), `/households/${syntheticHousehold}`, "audit links use the existing household route");
          if (width < 900) assert.ok(await evaluate("document.querySelector('.audit-record-link').getBoundingClientRect().height >= 44"), "audit record link has a touch-sized target");
        }
        if (path === "/families")
          await eventually(
            () =>
              evaluate(
                "document.body.textContent.includes('Synthetic family with a longer name')",
              ),
            "loaded family table",
          );
        if (path === "/forms" && width < 760) {
          assert.ok(await evaluate(`document.querySelector('.printable-form-directory h1').getBoundingClientRect().width >= ${width} - 100`), "form heading retains readable full-width layout");
        }
        if (path === "/households")
          await eventually(
            () =>
              evaluate(
                "document.body.textContent.includes('Synthetic household with a longer label')",
              ),
            "loaded household table",
          );
        const size = await evaluate(
          "({ width: innerWidth, page: document.documentElement.scrollWidth, overflow: [...document.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map(el => ({ tag: el.tagName, className: typeof el.className === 'string' ? el.className : '', width: Math.round(el.getBoundingClientRect().width) })) })",
        );
        assert.ok(
          size.page <= width + 1 && size.width <= width + 1,
          `${width}px ${path}: document overflow ${JSON.stringify(size)}`,
        );
        if (path === "/field")
          await eventually(
            () => evaluate("document.body.textContent.includes('23')"),
            "database field totals",
          );
        if (width < 760 && !path.includes("?")) {
          if (path === "/gis") {
            await eventually(
              () =>
                evaluate(
                  "!!document.querySelector('.leaflet-control-zoom-in')",
                ),
              "map zoom controls",
            );
            await eventually(
              () =>
                evaluate(
                  "document.querySelector('.leaflet-control-zoom-in')?.getBoundingClientRect().height >= 44",
                ),
              "touch-friendly map zoom control",
            );
          }
          assert.equal(
            await evaluate(
              "getComputedStyle(document.querySelector('#staff-navigation')).display",
            ),
            "none",
            "mobile navigation starts closed",
          );
          assert.ok(
            await evaluate(
              "document.querySelector('.mobile-menu').getBoundingClientRect().height >= 44",
            ),
          );
          await evaluate("document.querySelector('.mobile-menu').click()");
          assert.ok(await evaluate(`(() => {
            const nav = document.querySelector('#staff-navigation');
            const menu = document.querySelector('.mobile-menu');
            const rect = nav.getBoundingClientRect();
            const controls = [...nav.querySelectorAll('a, button')].filter(el => el.getClientRects().length);
            return getComputedStyle(nav).display !== 'none' && rect.width > 0 &&
              menu.getAttribute('aria-expanded') === 'true' &&
              menu.getAttribute('aria-controls') === nav.id &&
              rect.left >= 0 && rect.right <= ${width} + 1 && controls.length > 0 &&
              controls.every(el => el.getBoundingClientRect().height >= 44) &&
              document.documentElement.scrollWidth <= ${width} + 1;
          })()`), "opened navigation exposes labeled touch targets within viewport");
          await command("Input.dispatchKeyEvent", {
            type: "keyDown",
            key: "Escape",
            code: "Escape",
            windowsVirtualKeyCode: 27,
          });
          assert.equal(
            await evaluate(
              "document.activeElement === document.querySelector('.mobile-menu')",
            ),
            true,
          );
          assert.ok(await evaluate("document.querySelector('.mobile-menu').getAttribute('aria-expanded') === 'false' && getComputedStyle(document.querySelector('#staff-navigation')).display === 'none'"),
            "Escape closes navigation and updates its accessible state");
        }
        if (path.includes("?")) {
          assert.ok(
            await evaluate(`(() => {
            const page = document.querySelector('.resident-form-page[open]');
            page.scrollTop = page.scrollHeight;
            return page.getBoundingClientRect().width <= ${width} + 1;
          })()`),
            "person form fits viewport",
          );
          await evaluate("new Promise(done => requestAnimationFrame(done))");
          const invalidControls =
            await evaluate(`Array.from(document.querySelectorAll('.resident-form-page input, .resident-form-page select, .resident-form-page button')).filter(el => {
            const r = el.getBoundingClientRect(); return r.width > 1 && (r.left < -1 || r.right > ${width} + 1);
          }).map(el => ({ tag: el.tagName, label: el.getAttribute('aria-label') || el.textContent?.slice(0, 60), right: el.getBoundingClientRect().right }))`);
          assert.deepEqual(
            invalidControls,
            [],
            `person form controls fit ${width}px`,
          );
        }
        if (width === 390 && ["/field", "/families", "/forms", "/settings", "/audit"].includes(path)) {
          const screenshot = await command("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: false,
          });
          await writeFile(
            resolve(root, `.local/phase3-${path.slice(1)}-390.png`),
            Buffer.from(screenshot.data, "base64"),
          );
        }
      }
    }
    console.log(
      "PASS: synthetic authenticated routes at 320/375/390/768/1024/1280/1440px, no document overflow, mobile navigation visibility/Escape/focus, touch target and field aggregate checks. Physical mobile-device acceptance remains pending.",
    );
  } else {
    await command("Page.navigate", { url: origin });
    await eventually(
      () => evaluate("!!document.querySelector('#username')"),
      "application login shell",
    );
    await evaluate("navigator.serviceWorker.ready.then(() => true)");
    await eventually(
      () => evaluate("!!navigator.serviceWorker.controller"),
      "service worker controller",
    );
    const manifest = await command("Page.getAppManifest");
    assert.equal(manifest.errors.length, 0, "Manifest parse errors");
    const installability = await command("Page.getInstallabilityErrors");
    assert.deepEqual(
      installability.installabilityErrors,
      [],
      "Browser installability errors",
    );
    await evaluate("fetch('/api/v1/residents/').then(r => r.json())");
    assert.equal(
      await evaluate(`(async () => {
      for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys())
        if (new URL(request.url).pathname.startsWith('/api/')) return true;
      return false;
    })()`),
      false,
      "API responses must never enter a worker cache",
    );
    await evaluate(`(async () => {
      await (await caches.open('bims-pending-test')).put('/synthetic-operation', new Response('pending'));
      await new Promise((done, reject) => {
        const r = indexedDB.open('bims-pending-test', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('operations');
        r.onerror = reject;
        r.onsuccess = () => { const tx = r.result.transaction('operations', 'readwrite');
          tx.objectStore('operations').put('synthetic pending operation', 'op1');
          tx.oncomplete = () => { r.result.close(); done(); }; };
      });
      document.querySelector('#username').value = 'Synthetic unsaved draft'; window.__pwaDraft = true;
    })()`);
    revision = true;
    await evaluate(
      "navigator.serviceWorker.getRegistration().then(r => r.update()).then(() => true)",
    );
    await eventually(
      () =>
        evaluate(
          "navigator.serviceWorker.getRegistration().then(r => !!r.waiting)",
        ),
      "waiting update",
    );
    await eventually(
      () =>
        evaluate("document.body.textContent.includes('An update is ready.')"),
      "update notice",
    );
    assert.equal(
      await evaluate("document.querySelector('#username').value"),
      "Synthetic unsaved draft",
    );
    assert.equal(await evaluate("window.__pwaDraft"), true);
    assert.equal(await evaluate("caches.has('bims-pending-test')"), true);
    assert.equal(
      await evaluate(`new Promise((done) => { const r = indexedDB.open('bims-pending-test');
      r.onsuccess = () => { const tx = r.result.transaction('operations');
        const get = tx.objectStore('operations').get('op1'); get.onsuccess = () => done(get.result);
        tx.oncomplete = () => r.result.close(); }; })`),
      "synthetic pending operation",
    );
    // Leave the app to allow its waiting worker to activate naturally, without
    // skipWaiting or a forced reload. Then reopen its cached shell offline.
    await command("Page.navigate", { url: "about:blank" });
    await delay(400);
    await command("Network.enable");
    await command("Network.emulateNetworkConditions", {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    });
    await command("Page.navigate", { url: `${origin}/residents` });
    await eventually(
      () =>
        evaluate(
          "document.body?.textContent.includes('Cannot reach the staff service')",
        ),
      "offline shell with staff access blocked",
    );
    await eventually(
      () =>
        evaluate(`caches.keys().then(names =>
      names.includes('bims-shell-browser-update-check') &&
      names.filter(name => name.startsWith('bims-shell-')).length === 1)`),
      "natural activation and old-shell cleanup",
    );
    assert.equal(await evaluate("caches.has('bims-pending-test')"), true);
    assert.equal(
      await evaluate(`new Promise((done) => { const r = indexedDB.open('bims-pending-test');
      r.onsuccess = () => { const tx = r.result.transaction('operations');
        const get = tx.objectStore('operations').get('op1'); get.onsuccess = () => done(get.result);
        tx.oncomplete = () => r.result.close(); }; })`),
      "synthetic pending operation",
    );
    assert.equal(
      await evaluate(
        "document.body.textContent.includes('require manual review')",
      ),
      true,
    );
    await evaluate(
      "caches.open('bims-shell-browser-update-check').then(cache => cache.delete('/index.html'))",
    );
    await command("Page.navigate", { url: `${origin}/households` });
    await eventually(
      () =>
        evaluate(
          "document.body?.textContent.includes('The application shell is unavailable.')",
        ),
      "static offline fallback when cached shell is missing",
    );
    console.log(
      "PASS: desktop Chromium manifest/installability, shell install, API cache exclusion, deferred update, unsaved draft and pending-cache/IndexedDB preservation, offline route reopening and staff-access guard.",
    );
  }
} finally {
  socket?.close();
  processHandle.kill();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
