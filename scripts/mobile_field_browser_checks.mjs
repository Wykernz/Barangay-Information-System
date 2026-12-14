/** Dedicated field acceptance. All API/property values are isolated synthetic fixtures. */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

export async function checkMobileField({
  command,
  evaluate,
  eventually,
  origin,
  root,
  propertyWrites,
}) {
  await command("Page.addScriptToEvaluateOnNewDocument", {
    source: `Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:(ok,fail)=>{if(window.__gpsDenied) fail({code:1});else ok({coords:{latitude:0.0002,longitude:0.0003,accuracy:8.5}});}});`,
  });
  const click = (text) =>
    evaluate(
      `Array.from(document.querySelectorAll('.mobile-field button')).find(el=>el.textContent.trim()===${JSON.stringify(text)}).click()`,
    );
  const choose = async () => {
    await click("Choose");
    await eventually(
      () =>
        evaluate(
          "!!document.querySelector('.sheet-directory .mobile-property-card')",
        ),
      "authorized field directory",
    );
    await evaluate(
      "Array.from(document.querySelectorAll('.sheet-directory .mobile-property-card')).find(el=>el.textContent.includes('HU-SYNTHETIC-3')).click()",
    );
  };
  for (const width of [320, 360, 390, 412, 768, 1024, 1440]) {
    await command("Emulation.setDeviceMetricsOverride", {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: width < 768,
    });
    await command("Page.navigate", { url: `${origin}/field/map` });
    await eventually(
      () =>
        evaluate(
          "!!document.querySelector('[aria-label=\"Mobile field workspace\"]') && !!document.querySelector('.field-map-stage .leaflet-container')",
        ),
      `dedicated field route ${width}`,
    );
    await choose();
    assert.ok(
      await evaluate("(() => {const a=document.querySelector('.field-attribution').getBoundingClientRect();const s=document.querySelector('.field-bottom-sheet').getBoundingClientRect();return a.bottom<=s.top || a.left>=s.right || a.right<=s.left;})()"),
      `map attribution outside property sheet ${width}`,
    );
    assert.ok(await evaluate("!document.querySelector('.field-pwa-status')"), `no floating App overlap ${width}`);
    await evaluate("document.querySelector('[aria-label=\"Field menu\"][aria-expanded]').click()");
    assert.ok(
      await evaluate(`(() => {
        const button = [
          ...document.querySelectorAll('.mobile-menu button')
        ].find(el => el.textContent.includes('Lock workspace'));

        if (!button) return false;

        const style = getComputedStyle(button);

        const luminance = (color) => {
          const values = color.match(/[0-9.]+/g);

          if (!values || values.length < 3) return NaN;

          if (values.length === 4 && Number(values[3]) !== 1)
            return NaN;

          const channels = values.slice(0, 3).map(value => {
            const channel = Number(value) / 255;

            return channel <= 0.04045
              ? channel / 12.92
              : Math.pow((channel + 0.055) / 1.055, 2.4);
          });

          return (
            channels[0] * 0.2126 +
            channels[1] * 0.7152 +
            channels[2] * 0.0722
          );
        };

        const foreground = luminance(style.color);
        const background = luminance(style.backgroundColor);

        const contrast =
          (Math.max(foreground, background) + 0.05) /
          (Math.min(foreground, background) + 0.05);

        const rect = button.getBoundingClientRect();

        return (
          Number.isFinite(contrast) &&
          contrast >= 4.5 &&
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility === 'visible'
        );
      })()`),
      `readable menu button with WCAG AA contrast ${width}`,
    );
    assert.ok(await evaluate("!!document.querySelector('.mobile-menu [aria-label=\"Application connection and installation\"]')"), `App status in menu ${width}`);
    await evaluate("document.querySelector('[aria-label=\"Field menu\"][aria-expanded]').click()");
    assert.ok(
      await evaluate(`document.documentElement.scrollWidth <= ${width}+1`),
      `no document overflow ${width}`,
    );
    assert.ok(
      await evaluate(
        "(() => {const e=document.querySelector('.mobile-field');return e.scrollWidth<=e.clientWidth+1;})()",
      ),
      `no workspace overflow ${width}`,
    );
    assert.ok(
      await evaluate(
        "(() => {const r=document.querySelector('.field-map-stage').getBoundingClientRect(); const a=[...document.querySelectorAll('.field-capture-actions button')][0].getBoundingClientRect();return r.height>=200 && a.top>=0 && a.bottom<innerHeight-50;})()",
      ),
      `map and primary capture visible ${width}`,
    );
    assert.ok(
      await evaluate(
        "[...document.querySelectorAll('.field-capture-actions button,.mobile-bottom-nav button,.field-floating-controls button')].every(el=>{const r=el.getBoundingClientRect();return r.width>=44&&r.height>=44;})",
      ),
      `touch targets ${width}`,
    );
    await evaluate(
      "window.__gpsDenied=true; Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:(_ok,fail)=>fail({code:1})}}); document.querySelector('[aria-label=\"Capture GPS location\"]').click()",
    );
    await eventually(
      () =>
        evaluate(
          "document.querySelector('.mobile-field').textContent.includes('Location permission was denied')",
        ),
      "GPS permission denied",
    );
    await evaluate(
      "window.__gpsDenied=false; Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:ok=>ok({coords:{latitude:0.0002,longitude:0.0003,accuracy:8.5}})}}); document.querySelector('[aria-label=\"Capture GPS location\"]').click()",
    );
    try {
      await eventually(
        () =>
          evaluate(
            "document.querySelector('.field-state-line').textContent.includes('8.50') && !!document.querySelector('.leaflet-overlay-pane svg path')",
          ),
        "unsaved GPS and accuracy circle",
      );
    } catch (error) {
      console.log(
        await evaluate(
          "({text:document.querySelector('.mobile-field').textContent,paths:document.querySelectorAll('.leaflet-overlay-pane svg path').length, denied:window.__gpsDenied, mock:String(navigator.geolocation.getCurrentPosition)})",
        ),
      );
      throw error;
    }
    assert.equal(
      propertyWrites(),
      0,
      "GPS and manual selection never save automatically",
    );

    assert.ok(
      await evaluate(`(() => {
        const button = document.querySelector(
          '.field-primary-review'
        );

        const sheet = document.querySelector(
          '.field-bottom-sheet'
        );

        const nav = document.querySelector(
          '.mobile-bottom-nav'
        );

        if (!button || !sheet || !nav) return false;

        const b = button.getBoundingClientRect();
        const s = sheet.getBoundingClientRect();
        const n = nav.getBoundingClientRect();

        return (
          b.width >= 44 &&
          b.height >= 44 &&
          b.top >= s.top &&
          b.bottom <= s.bottom - 1 &&
          b.bottom <= n.top &&
          b.left >= s.left &&
          b.right <= s.right
        );
      })()`),
      `review action fully visible after GPS capture ${width}`,
    );

    if ([360, 390, 1440].includes(width)) {
      await evaluate("new Promise(done=>setTimeout(done,250))");
      const shot = await command("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
      });
      await writeFile(
        resolve(root, `.local/mobile-field-${width}.png`),
        Buffer.from(shot.data, "base64"),
      );
    }
    await click("Set location manually");

    await eventually(
      () =>
        evaluate(
          "!!document.querySelector('.field-review-form')",
        ),
      "manual capture controls available",
    );

    const manualMapClick = await evaluate(`(() => {
      const map = document.querySelector(
        '.field-map-stage .leaflet-container'
      );

      if (!map) {
        return { clicked: false, reason: 'Map unavailable' };
      }

      const r = map.getBoundingClientRect();

      const candidates = [
        [0.50, 0.25],
        [0.35, 0.25],
        [0.65, 0.25],
        [0.50, 0.35],
        [0.35, 0.35],
        [0.65, 0.35],
        [0.50, 0.15],
        [0.25, 0.40],
        [0.75, 0.40],
      ];

      for (const [fx, fy] of candidates) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;

        const target = document.elementFromPoint(x, y);

        if (!target || !map.contains(target)) continue;

        if (target.closest(
          '.field-bottom-sheet, ' +
          '.leaflet-control, ' +
          '.leaflet-marker-icon, ' +
          'button, a, input'
        )) continue;

        target.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            view: window,
          })
        );

        return {
          clicked: true,
          x,
          y,
          target: target.className?.baseVal ??
            String(target.className)
        };
      }

      return {
        clicked: false,
        reason: 'No unobstructed map target'
      };
    })()`);

    if (!manualMapClick.clicked) {
      const diagnostics = await evaluate(`(() => {
        const selectors = [
          '.mobile-field',
          '.mobile-field-body',
          '.field-capture',
          '.mobile-search',
          '.field-map-stage',
          '.leaflet-container',
          '.field-map-context',
          '.field-floating-controls',
          '.field-map-notice',
          '.field-bottom-sheet',
          '.mobile-bottom-nav'
        ];

        const elements = selectors.map(selector => {
          const el = document.querySelector(selector);

          if (!el) return { selector, missing: true };

          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);

          return {
            selector,
            classes: el.className,
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            bottom: r.bottom,
            position: s.position,
            zIndex: s.zIndex,
            pointerEvents: s.pointerEvents,
            overflow: s.overflow,
            maxHeight: s.maxHeight
          };
        });

        const map = document.querySelector(
          '.field-map-stage .leaflet-container'
        );

        const r = map.getBoundingClientRect();
        const points = [];

        for (const fy of [0.15, 0.25, 0.35, 0.5, 0.65, 0.8]) {
          for (const fx of [0.25, 0.5, 0.75]) {
            const x = r.left + r.width * fx;
            const y = r.top + r.height * fy;
            const el = document.elementFromPoint(x, y);

            points.push({
              x: Math.round(x),
              y: Math.round(y),
              tag: el?.tagName,
              classes: el?.getAttribute('class'),
              insideMap: !!el && map.contains(el),
              stack: document.elementsFromPoint(x, y)
                .slice(0, 5)
                .map(node => ({
                  tag: node.tagName,
                  classes: node.getAttribute('class')
                }))
            });
          }
        }

        return {
          viewport: {
            width: innerWidth,
            height: innerHeight
          },
          elements,
          points
        };
      })()`);

      console.log(
        "GIS MANUAL CAPTURE DIAGNOSTICS",
        JSON.stringify(diagnostics, null, 2),
      );

      const shot = await command("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
      });

      await writeFile(
        resolve(root, ".local/mobile-manual-failure.png"),
        Buffer.from(shot.data, "base64"),
      );
    }

    assert.ok(
      manualMapClick.clicked,
      `manual map target available ${width}: ${JSON.stringify(manualMapClick)}`,
    );
    await eventually(
      () =>
        evaluate(
          "document.querySelector('.field-review-form').textContent.includes('Reported accuracy: Unknown')",
        ),
      "manual pin clears GPS provenance",
    );
    await click("Properties");
    await eventually(
      () =>
        evaluate(
          "document.querySelectorAll('.mobile-property-list .mobile-property-card').length===3",
        ),
      "searchable properties tab",
    );
    await evaluate(
      "document.querySelector('.mobile-property-list .mobile-property-card').click()",
    );
    await eventually(
      () =>
        evaluate(
          "document.querySelector('.field-sheet-heading h1').textContent==='HU-SYNTHETIC-1'",
        ),
      "directory selection returns to map",
    );
    await click("Queue");
    await eventually(
      () =>
        evaluate(
          "document.querySelector('.mobile-field').textContent.includes('No current offline copy')",
        ),
      "queue requires prepared encrypted copy",
    );
    assert.equal(
      await evaluate(
        "document.querySelector('.mobile-field').textContent.includes('HU-SYNTHETIC-1')",
      ),
      false,
      "no decrypted/online property hidden behind tabs",
    );
    await click("Sync");
    await eventually(
      () =>
        evaluate("!!document.querySelector('[aria-label=\"Location sync\"]')"),
      "existing protected sync component",
    );
  }
  // Real WebCrypto + IndexedDB preparation and offline route reopening.
  await command("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 900,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await command("Page.navigate", { url: `${origin}/field` });
  await eventually(
    () =>
      evaluate(
        "!!document.querySelector('[aria-label=\"Offline records\"] form')",
      ),
    "offline preparation",
  );
  await evaluate(
    `(() => {const f=document.querySelector('[aria-label="Offline records"] form');f.querySelector('input[type=checkbox]').click();const el=f.querySelector('input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'12345678');el.dispatchEvent(new Event('input',{bubbles:true}));f.querySelector('button[type=submit]').click();})()`,
  );
  await eventually(
    () =>
      evaluate(
        "document.body.textContent.includes('Offline copy saved:') && document.body.textContent.includes('3 housing units')",
      ),
    "encrypted synthetic preparation",
  );
  await evaluate("navigator.serviceWorker.ready.then(()=>true)");
  await eventually(
    () => evaluate("!!navigator.serviceWorker.controller"),
    "shell controller",
  );
  await command("Network.enable");
  await command("Network.emulateNetworkConditions", {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  });
  await command("Page.navigate", { url: `${origin}/field/map` });
  await eventually(
    () => evaluate("!!document.querySelector('.mobile-field-lock form')"),
    "offline dedicated route requires PIN",
  );
  const unlock = async () => {
    await evaluate(
      `(() => {const f=document.querySelector('.mobile-field-lock form');const el=f.querySelector('input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'12345678');el.dispatchEvent(new Event('input',{bubbles:true}));f.querySelector('button[type=submit]').click();})()`,
    );
    await eventually(
      () => evaluate("!!document.querySelector('.field-map-stage')"),
      "PIN-unlocked map-first offline capture",
    );
  };
  await unlock();
  await choose();
  await evaluate(
    "Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:ok=>ok({coords:{latitude:0.0002,longitude:0.0003,accuracy:8.5}})}}); document.querySelector('[aria-label=\"Capture GPS location\"]').click()",
  );
  await eventually(
    () =>
      evaluate(
        "!![...document.querySelectorAll('.mobile-field button')].find(el=>el.textContent.trim()==='Review location')",
      ),
    "offline GPS draft",
  );
  await click("Review location");
  await evaluate(
    `(() => {const el=document.querySelector('.field-save-actions input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'12345678');el.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await click("Save location");
  await eventually(
    () =>
      evaluate(
        "document.querySelector('.mobile-field').textContent.includes('Saved locally / Pending synchronization')",
      ),
    "encrypted queue persisted offline",
  );
  await click("Queue");
  await eventually(
    () => evaluate("!!document.querySelector('.mobile-field-lock form')"),
    "queue tab relocks copy",
  );
  await evaluate(
    `(() => {const f=document.querySelector('.mobile-field-lock form');const el=f.querySelector('input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'12345678');el.dispatchEvent(new Event('input',{bubbles:true}));f.querySelector('button[type=submit]').click();})()`,
  );
  await eventually(
    () =>
      evaluate(
        "document.querySelector('.mobile-field').textContent.includes('1 pending synchronization')",
      ),
    "queue reopens from encrypted storage",
  );
  assert.ok(
    await evaluate(
      `new Promise(done=>{const r=indexedDB.open('bims-offline-vault');r.onsuccess=()=>{const q=r.result.transaction('snapshots').objectStore('snapshots').get('staff-registry');q.onsuccess=()=>done(!JSON.stringify(q.result).includes('HU-SYNTHETIC'));};})`,
    ),
    "no plaintext property identifier in IndexedDB envelope",
  );
  await click("Sync");
  await eventually(
    () =>
      evaluate(
        "document.querySelector('.mobile-field').textContent.includes('Reconnect and sign in to upload')",
      ),
    "offline never claims upload",
  );
  await command("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  console.log(
    "PASS: dedicated field route at 320/360/390/412/768/1024/1440px; map/capture visible, no overflow, touch targets, property selection, GPS/denial/accuracy, manual pin, four tabs, real encrypted preparation/offline reopening/queue persistence/relocking; screenshots 360/390/1440px. Synthetic APIs only.",
  );
}
