# Invision XR Studios — website

The studio's marketing site. The whole page is a scale model of an XR lab: scrolling walks through it room by room, and the same model opens in a VR headset, where you can stand inside each room at full size.

**Live site:** https://r2dapps.github.io/invisionxrstudios-website/

Built with [Vite](https://vite.dev) and [three.js](https://threejs.org). No framework, no backend.

## Run it locally

You need Node.js 20.19 or newer.

```bash
npm install
npm run dev
```

This opens http://localhost:5183 in your browser.

> Do not open `index.html` with Live Server or by double-clicking it. The page imports npm packages, which only work through the dev server or a build. Without them the 3D model and the fonts will not load.

## Build and deploy

```bash
npm run build     # writes the finished site to dist/
npm run preview   # serves dist/ locally to check it
```

Every push to `main` is built and published to GitHub Pages by `.github/workflows/deploy.yml`. The build uses relative paths, so `dist/` also works on any other static host or sub-folder.

## Before going live

- **Contact email.** `src/site.config.js` holds a placeholder address. The enquiry form opens an email draft addressed to it; nothing is sent by the site itself.
- **Facts and figures.** Platforms, rollout times and the workstation ratio in the lab configurator were carried over from the previous page. Check them.

## Where things are

| Path | What it holds |
| --- | --- |
| `index.html` | All page content and copy |
| `src/styles.css` | Styles, colour tokens, light and dark themes |
| `src/main.js` | Page behaviour: scroll-driven camera, key plan, configurator, enquiry form |
| `src/site.config.js` | Site name and contact email |
| `src/scene/rooms.js` | Room list, floor-plan coordinates and headset standing points |
| `src/scene/lab.js` | The 3D lab model, built from code (no model files) |
| `src/scene/materials.js` | Colour palettes for the model: light, dark and headset |
| `src/scene/stage.js` | Renderer, lights, camera shots per section, automatic quality scaling |
| `src/scene/xr.js` | WebXR: VR and AR sessions, controllers, in-headset panels |
| `src/assets/logo.png` | Logo used on the page (single colour, tinted by the theme) |
| `public/` | Files copied as-is: favicon and the original logo artwork |
| `ref/` | The previous single-file version of the site, kept for reference |

### Common edits

- **Copy:** edit `index.html`. The headset panels read their text from the same elements (those marked `data-xr`), so there is one place to change it.
- **Camera angle for a section:** the `SHOTS` table at the top of `src/scene/stage.js`.
- **Colours:** CSS variables at the top of `src/styles.css` for the page, `THEMES` in `src/scene/materials.js` for the model. One rule runs through both: physical things are plaster, digital things are vermilion.
- **Lab configurator:** the sector text and rollout times are in `src/main.js`; the workstation ratio is `workstationsFor` in `src/scene/rooms.js`.

## Viewing it in a headset

WebXR only works over HTTPS or on `localhost`, so use the live site or one of the options below.

- **Quest 2, 3 or 3S, standalone.** Open the live site in the headset's own browser and choose **Step inside in VR**. On a headset with passthrough, **Place it on your table** puts the model in your room.
- **Quest connected to a PC.** Start Quest Link, Air Link or Steam Link first, then open the site in Chrome or Edge on the PC. The same button appears and sends the scene to the headset.
- **Testing a local build on a Quest.** Connect the headset by USB with developer mode on, run `adb reverse tcp:5183 tcp:5183`, then open `http://localhost:5183` in the headset browser.
- **No headset.** Add `?xrpreview=table` to the URL to see the headset scene on a desktop, with the mouse as the pointer. Use a room id (`vr`, `ar`, `twin`, `class`, `entry`) instead of `table` to start inside a room, and `&kind=ar` for the passthrough look.

In the headset: point at a room and pull the trigger (or pinch) to stand inside it; squeeze the grip, or select **Back to the model**, to return to the table.

## Performance

- The page script is small and loads first; three.js and the scene load as a separate chunk, so text never waits for the model.
- If the frame rate stays low, the model lowers its resolution and shadow detail in steps instead of stuttering.
- With "reduce motion" switched on in the operating system, idle animation and camera easing are turned off.
