import assert from "node:assert/strict";

const MAP = '[aria-label="Offline geographic map"]';
const CAPTURE = '[aria-label="Offline house location"]';
const PREVIEW = '[aria-label="Offline location preview"]';

export async function checkOfflineGeographicMap({
  command,
  evaluate,
  eventually,
  origin,
  capture,
}) {
  console.log("Checking offline geographic capture...");

  const clickButton = async (label) => {
    await evaluate(`(() => {
      const button = Array.from(
        document.querySelectorAll('button')
      ).find(el =>
        el.textContent.trim() === ${JSON.stringify(label)}
      );

      if (!button || button.disabled) {
        throw new Error(
          'Required button is unavailable: ' +
          ${JSON.stringify(label)}
        );
      }

      button.click();
    })()`);
  };

  const readDraft = () =>
    evaluate(`(() => {
      const form = document.querySelector(
        ${JSON.stringify(CAPTURE)} + ' form'
      );

      return {
        latitude: form.querySelector(
          'input[min="-90"]'
        ).value,

        longitude: form.querySelector(
          'input[min="-180"]'
        ).value,

        accuracy: form.querySelector(
          'input[max="999999.99"]'
        ).value,

        source: form.querySelector(
          'input[maxlength="200"]'
        ).value
      };
    })()`);

  const waitForMap = async () => {
    await eventually(
      () =>
        evaluate(`(() => {
          const map = document.querySelector(
            ${JSON.stringify(MAP)}
          );

          return Boolean(
            map?.querySelector('.leaflet-container') &&
            map?.querySelector('.leaflet-overlay-pane svg path') &&
            map?.querySelector('.leaflet-control-zoom-in')
          );
        })()`),
      "offline geographic boundary and Leaflet controls",
    );
  };

  const openMap = async () => {
    await clickButton("Open geographic map");
    await waitForMap();
  };

  const unlockCopy = async () => {
    await evaluate(`(() => {
      const form = Array.from(
        document.querySelectorAll('form')
      ).find(el =>
        el.textContent.includes('Offline app PIN')
      );

      const pin = form.querySelector(
        'input[type=password]'
      );

      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      ).set.call(pin, '12345678');

      pin.dispatchEvent(
        new Event('input', { bubbles: true })
      );

      form.querySelector('button').click();
    })()`);

    await eventually(
      () =>
        evaluate("document.body.textContent.includes('Synthetic Resident')"),
      "offline copy unlocked again",
    );
  };

  // 1. Verify that the public geographic resources
  // are present in the service worker cache.

  const cachedAssets = await evaluate(`(async () => {
    const assets = [];

    for (const name of await caches.keys()) {
      if (!name.startsWith('bims-shell-')) continue;

      const cache = await caches.open(name);

      for (const request of await cache.keys()) {
        assets.push(new URL(request.url).pathname);
      }
    }

    return assets;
  })()`);

  assert.ok(
    cachedAssets.includes("/maps/payahan.geojson"),
    "Payahan boundary must be precached",
  );

  assert.ok(
    cachedAssets.some((path) => /OfflineGeographicMap-.*\.js$/.test(path)),
    "Lazy geographic module must be precached",
  );

  assert.equal(
    await evaluate("navigator.onLine"),
    false,
    "Browser must remain disconnected",
  );

  console.log("PASS: cached geographic resources.");

  // 2. Confirm the geographic map is loaded
  // only when explicitly requested.

  assert.equal(
    await evaluate(`Boolean(document.querySelector(${JSON.stringify(MAP)}))`),
    false,
    "Geographic map must start closed",
  );

  await openMap();

  assert.ok(
    await evaluate(`document.querySelector(
      ${JSON.stringify(MAP)}
    ).textContent.includes('Indicative boundary')`),
    "Boundary verification status must remain visible",
  );

  console.log("PASS: lazy geographic rendering offline.");

  // 3. Confirm that the previous GPS draft
  // is preserved when opening the map.

  const gpsDraft = await readDraft();

  assert.equal(gpsDraft.latitude, "12.345679");
  assert.equal(gpsDraft.longitude, "124.123457");
  assert.equal(Number(gpsDraft.accuracy), 8.5);

  assert.equal(gpsDraft.source, "Browser device position");

  await eventually(
    () =>
      evaluate(`Boolean(document.querySelector(
        ${JSON.stringify(MAP)} +
        ' .leaflet-marker-pane .leaflet-marker-icon'
      ))`),
    "GPS draft marker rendered",
  );

  await eventually(
    () =>
      evaluate(`(() => {
        const paths = Array.from(
          document.querySelectorAll(
            ${JSON.stringify(MAP)} +
            ' .leaflet-overlay-pane svg path'
          )
        );

        return paths.some(path =>
          /[aA]/.test(path.getAttribute('d') || '')
        );
      })()`),
    "GPS accuracy circle rendered",
  );

  console.log("PASS: GPS draft and accuracy circle.");

  // 4. Check zooming using the real Leaflet controls.

  await clickButton("View barangay boundary");

  const boundaryPath = () =>
    evaluate(`document.querySelector(
      ${JSON.stringify(MAP)} +
      ' .leaflet-overlay-pane svg path'
    )?.getAttribute('d')`);

  await new Promise((done) => setTimeout(done, 700));

  const beforeZoom = await boundaryPath();

  await evaluate(`document.querySelector(
    ${JSON.stringify(MAP)} +
    ' .leaflet-control-zoom-in'
  ).click()`);

  await eventually(async () => {
    const current = await boundaryPath();
    return Boolean(current && current !== beforeZoom);
  }, "boundary geometry changes after zoom");

  console.log("PASS: offline map zoom.");

  // 5. Perform real browser pointer interactions.

  const mapBounds = async () =>
    evaluate(`(() => {
      const map = document.querySelector(
        ${JSON.stringify(MAP)} + ' .leaflet-container'
      );

      map.scrollIntoView({
        block: 'center',
        inline: 'nearest'
      });

      const rect = map.getBoundingClientRect();

      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        width: rect.width,
        height: rect.height
      };
    })()`);

  const bounds = await mapBounds();

  assert.ok(bounds.width > 100);
  assert.ok(bounds.height > 100);

  const beforePan = await evaluate(`document.querySelector(
    ${JSON.stringify(MAP)} + ' .leaflet-map-pane'
  ).style.transform`);

  await command("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: bounds.x,
    y: bounds.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });

  for (let step = 1; step <= 5; step++) {
    await command("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: bounds.x + step * 12,
      y: bounds.y + step * 4,
      button: "left",
      buttons: 1,
    });
  }

  await command("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: bounds.x + 60,
    y: bounds.y + 20,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });

  await eventually(
    () =>
      evaluate(`document.querySelector(
        ${JSON.stringify(MAP)} + ' .leaflet-map-pane'
      ).style.transform !== ${JSON.stringify(beforePan)}`),
    "offline map panning",
  );

  assert.deepEqual(
    await readDraft(),
    gpsDraft,
    "Panning must not change the proposed house location",
  );

  console.log("PASS: offline map panning.");

  // 6. Select a different location manually.

  await new Promise((done) => setTimeout(done, 700));

  const selection = await mapBounds();

  await command("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: selection.x + 45,
    y: selection.y - 30,
    button: "left",
    clickCount: 1,
  });

  await command("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: selection.x + 45,
    y: selection.y - 30,
    button: "left",
    clickCount: 1,
  });

  await eventually(
    () =>
      evaluate(
        "document.body.textContent.includes('Location selected on the geographic map')",
      ),
    "manual geographic selection",
  );

  const manualDraft = await readDraft();

  assert.notDeepEqual(
    [manualDraft.latitude, manualDraft.longitude],
    [gpsDraft.latitude, gpsDraft.longitude],
    "Manual selection must update coordinates",
  );

  assert.ok(Number.isFinite(Number(manualDraft.latitude)));
  assert.ok(Number.isFinite(Number(manualDraft.longitude)));

  assert.equal(
    manualDraft.accuracy,
    "",
    "Manual selection must clear outdated GPS accuracy",
  );

  assert.equal(
    manualDraft.source,
    "",
    "Manual selection must require its own source",
  );

  assert.equal(
    await evaluate(
      "document.body.textContent.includes('Encrypted house location queued')",
    ),
    false,
    "Map selection must not queue a location automatically",
  );

  console.log("PASS: manual location selection.");

  // 7. Verify narrow-screen layout.

  for (const width of [320, 375, 390, 768, 1024, 1280, 1440]) {
    await command("Emulation.setDeviceMetricsOverride", {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: width < 760,
    });

    await evaluate(
      "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))",
    );

    const dimensions = await evaluate(`(() => {
      const map = document.querySelector(
        ${JSON.stringify(MAP)} + ' .leaflet-container'
      );

      const rect = map.getBoundingClientRect();

      return {
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth,
        mapWidth: rect.width,
        mapLeft: rect.left,
        mapRight: rect.right
      };
    })()`);

    assert.ok(
      dimensions.pageWidth <= width + 1,
      "Offline page overflows at " +
        width +
        "px: " +
        JSON.stringify(dimensions),
    );

    assert.ok(
      dimensions.mapWidth > 100 &&
        dimensions.mapLeft >= -1 &&
        dimensions.mapRight <= width + 1,
      "Geographic map overflows at " + width + "px",
    );

    if (capture) await capture(width);
    console.log("PASS: offline geographic layout at " + width + "px.");
  }

  await command("Emulation.clearDeviceMetricsOverride");

  // 8. Ensure the geographic view has not
  // requested external map tiles.

  const externalResources = await evaluate(`(() => {
    return performance.getEntriesByType('resource')
      .map(entry => entry.name)
      .filter(name => {
        const url = new URL(name);

        return (
          ['http:', 'https:'].includes(url.protocol) &&
          url.origin !== ${JSON.stringify(origin)}
        );
      });
  })()`);

  assert.deepEqual(
    externalResources,
    [],
    "Offline geographic view must not load external resources",
  );

  assert.equal(
    await evaluate(`document.querySelectorAll(
      ${JSON.stringify(MAP)} + ' .leaflet-tile'
    ).length`),
    0,
    "Offline geographic map must not render external tiles",
  );

  console.log("PASS: no external map resources observed.");

  // 9. Verify session locking removes
  // the map and sensitive draft.

  await clickButton("Lock copy");

  await eventually(
    () =>
      evaluate(`(() => {
        return (
          !document.querySelector(${JSON.stringify(MAP)}) &&
          !document.querySelector(${JSON.stringify(PREVIEW)}) &&
          !document.querySelector(${JSON.stringify(CAPTURE)}) &&
          !document.body.textContent.includes('Synthetic Resident')
        );
      })()`),
    "locked session removes sensitive geographic data",
  );

  await unlockCopy();

  const reopenedDraft = await readDraft();

  assert.equal(reopenedDraft.latitude, "");
  assert.equal(reopenedDraft.longitude, "");

  console.log("PASS: geographic session locking.");

  // 10. Simulate an unavailable geographic boundary.
  // Modify only the isolated browser's public shell cache.

  await command("Network.setCacheDisabled", {
    cacheDisabled: true,
  });

  await command("Network.clearBrowserCache");

  const removed = await evaluate(`(async () => {
    const removed = [];

    for (const name of await caches.keys()) {
      if (!name.startsWith('bims-shell-')) continue;

      const cache = await caches.open(name);

      const response = await cache.match(
        '/maps/payahan.geojson'
      );

      if (!response) continue;

      removed.push({
        name,
        content: await response.text(),
        contentType:
          response.headers.get('Content-Type') ||
          'application/geo+json'
      });

      const deleted = await cache.delete(
        '/maps/payahan.geojson'
      );

      if (!deleted) {
        throw new Error(
          'Failed to remove the cached boundary'
        );
      }
    }

    return removed;
  })()`);

  assert.ok(
    removed.length > 0,
    "Expected at least one cached boundary to remove",
  );

  try {
    assert.equal(
      await evaluate(`(async () => {
        for (const name of await caches.keys()) {
          if (!name.startsWith('bims-shell-')) continue;

          const cache = await caches.open(name);

          if (await cache.match('/maps/payahan.geojson')) {
            return true;
          }
        }

        return false;
      })()`),
      false,
      "Boundary must be absent from shell caches",
    );

    await command("Network.setBlockedURLs", {
      urls: [`${origin}/maps/payahan.geojson`],
    });

    assert.equal(
      await evaluate("navigator.onLine"),
      false,
      "Browser must remain offline",
    );

    await clickButton("Open geographic map");

    await eventually(
      () =>
        evaluate(
          "document.body.textContent.includes('Local geographic boundary is unavailable')",
        ),
      "unavailable geographic boundary fallback",
    );

    assert.ok(
      await evaluate(
        `Boolean(document.querySelector(${JSON.stringify(PREVIEW)}))`,
      ),
      "Coordinate preview must survive geographic failure",
    );

    assert.equal(
      await evaluate(`Boolean(document.querySelector(
        ${JSON.stringify(MAP)} + ' .leaflet-container'
      ))`),
      false,
      "Unavailable boundary must not display a geographic map",
    );

    console.log("PASS: missing geographic boundary fallback.");
  } catch (error) {
    const diagnostic = await evaluate(`(() => {
      const map = document.querySelector(
        ${JSON.stringify(MAP)}
      );

      return {
        online: navigator.onLine,
        controlled: Boolean(
          navigator.serviceWorker.controller
        ),
        mapPresent: Boolean(map),
        mapText: map?.textContent || null,
        leafletPresent: Boolean(
          map?.querySelector('.leaflet-container')
        ),
        previewPresent: Boolean(
          document.querySelector(
            ${JSON.stringify(PREVIEW)}
          )
        )
      };
    })()`);

    console.error(
      "Geographic fallback diagnostic:",
      JSON.stringify(diagnostic, null, 2),
    );

    throw error;
  } finally {
    // Restore the original boundary even if
    // an acceptance assertion fails.

    try {
      await evaluate(`(async () => {
        const resources = ${JSON.stringify(removed)};

        for (const resource of resources) {
          const cache = await caches.open(resource.name);

          await cache.put(
            '/maps/payahan.geojson',
            new Response(resource.content, {
              headers: {
                'Content-Type': resource.contentType
              }
            })
          );
        }
      })()`);
    } finally {
      await command("Network.setBlockedURLs", {
        urls: [],
      });

      await command("Network.setCacheDisabled", {
        cacheDisabled: false,
      });
    }
  }

  // 11. Confirm that the restored public resource
  // can be loaded again without reconnecting.

  assert.equal(
    await evaluate("navigator.onLine"),
    false,
    "Recovery must work while disconnected",
  );

  await clickButton("Retry local map");

  await waitForMap();

  await clickButton("Close geographic map");

  assert.ok(
    await evaluate(
      `Boolean(document.querySelector(${JSON.stringify(PREVIEW)}))`,
    ),
    "Closing the recovered map must retain coordinate preview",
  );

  console.log("PASS: geographic resource recovery.");

  console.log("PASS: offline geographic browser acceptance checks completed.");
}
