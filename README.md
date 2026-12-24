# 190 SL · La Route du Soleil

A browser driving game. You drive a 1955–63 Mercedes-Benz 190 SL (W121 BII) along an invented
stretch of the Côte d'Azur and Provence: coastal corniche, a hill village, lavender fields,
a lighthouse cape and a mountain col. The time of day runs while you drive, and the radio plays
jazz and bossa nova. Built with three.js (vendored, r170) and Basis Universal texture compression.

![Silver 190 SL on the coast road](docs/previews/190sl.jpg)

[Rear three-quarter view](docs/previews/rear.jpg) · [Cockpit in rain](docs/previews/cockpit.jpg) · [Strawberry red after rain](docs/previews/after-rain.jpg)

[Coastal villas](docs/previews/coast.jpg) · [Hill village](docs/previews/village.jpg)

[Sierra sunrise](docs/previews/sierra.jpg) · [Riviera souvenirs](docs/previews/souvenirs.jpg)

## Run

It needs a static web server, because ES modules don't load from `file://`:

```sh
python3 -m http.server 8190
# then open http://localhost:8190
```

Any static host works too (GitHub Pages, Netlify…).

## Controls

| Key | Action |
| --- | --- |
| W A S D / Z Q S D / arrows | Drive and steer |
| Space | Handbrake |
| R | Roof: open → soft top → hardtop |
| C | Camera: chase / cockpit / cinema / far |
| L | Headlights |
| V on the Riviera or RAIN | Toggle rain |
| E or Shift / F or Ctrl | Gear up / down (manual) |
| X | Automatic / manual gearbox |
| [ ] | Time −/+ 1 hour |
| T | Day length |
| N / M | Next track / mute |
| B or tap the map | Back on the road |
| Y or tap the count | Find a missing souvenir or replay a finished tour |
| V or Ride along | Start or stop the guided Sierra drive |
| G or Esc | Menu (car, journey, settings) |
| H | Hide the interface |
| F3 | Toggle the performance dashboard |

On phones and tablets, on-screen buttons appear. Drag with the mouse to look around.

The instruments can be used directly: drag the hands of the glovebox clock to set the hour (one
turn is one hour), use the bakelite knobs on the instrument panel to switch the gearbox (A / M)
and the day length, the radio's chrome piano keys for the roof, camera, headlights and rain, its left
knob to mute and its right knob to change the track.

## Driving and collecting

**Touring** is the default. Steering becomes gentler as speed increases. Tap for
small corrections and hold for tighter corners. **Sport** gives a more direct response.
In automatic, press **↓** or **S** to reverse from rest. While moving forward,
hold it to brake and then reverse. Press **↑** or **W** to drive forward again.
The gearbox knob shows **R** in reverse. On a standard
gamepad, steer with the left stick and use the right trigger for gas and the left for braking.

The game opens on **Coast** by the sea. Choose **Cruise** to explore freely. **Coast**, **Cape** and **Pass** have 36, 48 and
60 souvenirs respectively. Follow the gold dots on the map. Each set starts with
five croissants on Coast, Menton lemons on Cape or lavender bouquets on Pass.
Look for a gold-foiled champagne bottle at the end of each set.

Collect all six in any order to unlock one of 24 postcards. Tap a stamp in the
Atelier to read it again. Collect all six in sequence to earn a star and a magnet
that pulls in the next three souvenirs from up to 3.8 m away. Each tour saves its
progress locally. Stars and postcards survive replays.

**Sierra** in the route menu is a solo drive with an 11.1 km
desert loop. Select **Start Sierra** and drive, or press **V** for a guided ride
with seven camera angles. Steering, braking or accelerating returns control to
you. With the day cycle enabled, the guided ride progresses from dawn to sunset.
The camera and landscape take inspiration from [Jamiroquai’s Cosmic Girl video](https://www.youtube.com/watch?v=D-NvQ6VJYtE).
The game uses its own geometry and the radio recordings credited below.

Run the driving tests with `node --test tests/driving.test.mjs` on Node 22.15+.

## Inspect the car

In the Atelier, drag the scene to orbit the car and scroll over the scene to zoom.
Press **H** to hide the panel and stop the automatic orbit. Press **H** again to
restore it. The **Still** day length holds the sun in place.

Choose **Clear**, **Rain** or **After rain** under Météo. Rain starts the wipers
and the automatic headlights. After rain keeps the road wet under a clearing sky.
On fully wet pavement the tyres have 19% less grip. Brake earlier before bends.

| Quality | Scenery reflections on the car | Shadow map | Multisampling |
|---|---|---|---|
| Low | Sky and ground only | 1024 | Off |
| Medium | 128 px per cube face | 2048 | Off |
| High | 256 px per cube face | 2048 | Up to 4× |
| Ultra | 256 px per cube face | 4096 | Up to 4× |

**Auto** chooses a starting profile from the screen and hardware, then adjusts
resolution and graphics settings as frame rate changes. Low also disables bloom.
Desktop rendering adds temporal anti-aliasing and two shadow cascades, each at
the resolution listed above. Ultra adds supersampling on standard-density displays
at up to 1.5× per axis within the rendering budget.
Picking a specific tier locks it until you select Auto again. On desktop, Auto
can render the scene at 85% or 70% per axis and reproject samples into an
output-sized history buffer. Auto turns off multisampling while upscaling.
On touch devices it scales the entire frame and uses FXAA. Local reflections
refresh one face per frame as the car moves or the light changes. The two cockpit
mirrors share one rear camera. The side mirror crops the left side of that view.

### Resource use and profiling

Press **F3** to see frame rate, CPU and GPU time, scene and output resolution,
draw calls, triangles, active scenery, estimated GPU memory and the three
costliest passes. Measurements include reflections and shadows. CPU time covers
game and rendering work on the main thread. GPU timing needs the WebGL timer
query extension. Without it the panel displays a dash and ranks CPU times.
Scenery counts include active instances outside the view. Memory estimates
count scene buffers, textures and render targets, including some buffers yet to
be uploaded. Browser and driver overhead and temporary allocations are excluded.

| Profile | Target FPS | GPU memory goal |
|---|---:|---:|
| Low | 30 | 300 MiB |
| Medium | 60 | 600 MiB |
| High | 60 | 1024 MiB |
| Ultra | 60+ | 2048 MiB |

Actual usage depends on the device and resolution. Auto uses observed frame times. The scenery
system keeps full terrain resolution nearby, switches distant groves to
billboards and reuses grass buffers ahead of the car. A terrain ridge can hide
an entire grove. Desktop shadows update nearby every frame and cache the outer
cascade for up to six frames depending on quality, light and camera movement.
Ultra refreshes both each frame.

The game starts with small surface maps. Supported desktop GPUs progressively
load KTX2 maps after the first frame. Medium prioritizes road and colour maps.
High and Ultra also stream surface normals. JPEGs remain available for fallback.
Switching between Sierra and the coast releases the previous region, so returning
can briefly pause while it rebuilds. Changing Riviera tours reuses the region.

For a repeatable comparison, run the local server above, install Python Playwright
and Chromium, then run `python tools/benchmark.py`. It records three 640×360
Medium frames on Coast, including different reflection faces, and writes the
images to `/tmp/190sl-benchmark`. Compare submissions against the same drive and
profile. Use F3 in a continuous drive on the target hardware to assess FPS.
Run `node --test tests/*.mjs` for simulation, terrain, occlusion and texture tests.

## Driving conditions

Open the roof with **R** and use the chase camera to see the scarf trail in the breeze.
Both ends respond to the car’s forward and lateral speed, its heading and the wind.
The fabric settles as the roof closes. The **Passenger** checkbox in the Atelier adds
a second occupant. On the Riviera, **V** brings in a shower. The pavement dries gradually when it clears.
Traffic follows both lanes, and pedestrians walk outside the carriageway near the port
and village.

Run the scarf regression tests with Node.js 24 using `node --test tests/scarf.test.mjs`.

## Interface

Every element copies the 190 SL's own dashboard, measured from photos of original cars:

- the instrument panel is painted in the body colour you choose, under a dark padded cowl with a
  chrome strip;
- rev counter (left, "RPM x100 UPM", 5-70, red mark near 6000) and speedometer (right,
  0-210 km/h with odometer and trip drums): black faces, white numerals, a thin inner ring, cream
  needles on domed silver caps, thick chrome bezels;
- small oil-pressure (ÖL, kg/cm²) and water-temperature (WASSER, °C) gauges below them, a red
  charge lamp between them, and tell-tale jewels;
- a clock with a black face and gold hands in the glovebox lid;
- a chrome valve radio with a black dial glass, two big knobs and piano keys;
- black bakelite pull knobs with chrome collars;
- the menu follows the FAA guidance for flight deck displays (AC 25-11B): every setting and
  its value on one page, one choice open at a time, green for selected and go, amber only for
  a damaged car, and a tick beside the colour. At speed the radio and knobs fade out until the
  mouse moves or the picture is tapped
- the same dial faces are used as textures on the 3D dashboard of the car.

The map is the only instrument the real car does not have; it is drawn as one more of its gauges.

## Photo mode

Stop the car, then press **P** or the PHOTO button in the drive HUD. The game pauses (time of day, traffic and engine sound stop) and a camera appears: drag to orbit, scroll or pinch to dolly, tap the picture to focus, and set focal length (28-135 mm), aperture (f/1.4-f/16) and quality. The shutter accumulates 64 to 256 raw samples: sub-pixel jitter for anti-aliasing, a lens-disc offset for depth of field, a jittered sun inside a widened disc for soft shadows, and every third sample lit by a shadow-casting sky light drawn from the cosine-weighted hemisphere. The samples are averaged in linear HDR, then tone mapped with the live exposure. Save downloads a PNG (share sheet on touch devices). Escape or CLOSE returns to the drive. Resolution is up to 2x the device pixels, capped at 8 MP (4 MP on touch).

Limitation: the environment map supplies most of the ambient light and cannot be occluded per sample, so the sky-occlusion term adds only a small part of the contact darkening.

## Camera and road effects

- **Drawing less** (`src/batch.js`, `Roster` in `src/stream.js`): parts of the car that move together
  and share a material are drawn as one piece, and taken apart again for a crash. Leaf shadows use
  part of the leaves, solid surfaces are drawn before leaves so they can hide them, and the scene
  lists only the plants in range.
- **Emblems** (`src/emblems.js`): ridged star in its drum, enamel bonnet badge, ring and raised
  "190 SL" script on the boot, modelled after photographs of the cars.
- **Years** (`src/models.js`): the car can be chosen as a 1955 Sport, 1955, 1956, 1957, 1959, 1960 or 1961, with the tail lamps, door chrome, plate lamps, overriders, hardtop window, boot handle and indicators of that year.
- **Weight and grip** (`src/feel.js`): the camera hangs on a loose spring, so it swings wide in a
  bend, dips under braking and settles late. From about half of the available grip a fine tremble,
  tyre scrub and a rising squeal say how much is left. On a steady straight all of it is silent.
  **Camera shake** in the menu sets the strength; a gamepad rumbles with it.

- **Lens:** flares are added to the HDR image before tone mapping, from the sun by day and from the lighthouse, village lamps and the car's own lamps at night. Each flare has a glow, a horizontal streak that reaches further in red, a six-blade aperture star and colour-fringed ghosts. The depth buffer hides a flare behind trees, walls or the windscreen frame.
- **Windscreen:** seen from the cockpit into a low sun, the dusty windscreen and its wiper arcs light up.
- **Optics:** lateral chromatic fringe towards the frame edges, and film grain that changes at 24 fps. The flare pass switches itself off when there is nothing to draw.
- **Head motion:** in the cockpit the head leans into bends, nods under braking and picks up road roughness, more of it off the road. Respects reduced-motion settings.
- **Hard knocks:** the head is thrown towards the obstacle and recoils, the edges of vision flush red, and on the worst crashes the eyes close for a moment. The chase camera shakes.
- **Tyre marks:** rubber on the tarmac from slides and locked wheels, dark ruts off the road.
- **Headlamps:** at night the beams show in the air.
- **Crash sounds:** a metal crunch, ringing panels and falling glass, scaled by how hard you hit, and a rasping scrape along walls.

## Damage

The collision model uses the component of velocity into a surface for crush
and the sliding component for scrapes. A tree concentrates the load into a smaller
area than a wall. Off-centre impacts can turn the car. The bonnet, boot and
trim deform around the contact point, and sliding wears paint down to primer.

Repeated impacts can bend wheels and steering, reduce engine power and tear away
bumpers, lamps, the mirror or wheels. A lost wheel, collapsed suspension, major
engine damage or structural failure can end a drive. Press **G** and choose
**Repair Car** or **Réparer** to restore the car. Recovery keeps damage intact.
Condition and a bounded history of body marks are saved locally. Loose debris
clears when entering the Atelier. These are gameplay approximations without
real-world crash-test calibration.

## Colours

The Atelier offers the factory colours documented for the 190 SL. Paint is listed with DB codes.
Interior leathers, soft-top canvas and hardtop colours are offered separately.

- **Paint**: 040 Black, 050 White, 158 White Grey, 608 Ivory, 166 Blue Grey, 334 Light Blue,
  380 Dolphin Blue, 180 Silver Grey Metallic, 190 Graphite Grey Metallic, 534 Fire Engine Red,
  543 Strawberry Red Metallic, 213 Pearl Green, 274 Light Green Metallic (special order),
  423 Dark Tobacco Brown (special order), Tunis Beige.
- **Leather**: Red, Black, Cognac, Bamboo, Parchment, Blue, Green, Grey, Brown, Maroon.
- **Soft top**: Black, Beige, Grey and Blue canvas.
- **Hardtop**: body colour, Black, Silver Grey or Ivory.

Sources: 190SL Group colour charts for
[1958](https://190slgroup.com/tech/technical/te_color_1958colors.htm),
[1961](https://www.190slgroup.com/tech/technical/te_color_1961colors.htm) and
[1963](https://www.190slgroup.com/tech/technical/te_color_1963colors.htm);
K&K Manufacturing [paint codes](https://www.kkmfg.com/190paint.php),
[tech info](https://www.kkmfg.com/190techinfo.php) and [leather](https://www.kkmfg.com/leather3.php);
[Bechtel Classic](https://www.bechtelclassic.com/42n149);
[Wikipedia](https://en.wikipedia.org/wiki/Mercedes-Benz_190_SL).

The hex values in `src/palette.js` are screen approximations of paint chips. They are not
colorimetric matches. Interior codes differ between sources, and the soft-top colours are the
ones commonly seen on cars rather than a documented factory list.

## Music

The radio plays *Bossa Antigua*, *George Street Shuffle*, *Shades of Spring*,
*Off to Osaka* and *Night on the Docks - Sax* by [Kevin MacLeod](https://incompetech.com/music/royalty-free/),
licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
These tracks were loudness normalized and re-encoded as stereo MP3s for streaming.
Playback loads one track at a time from the game host.

Set radio and engine levels under **Settings** in the menu. While driving, scroll over
the left radio knob to change volume, press **M** to mute or resume, and **N** to skip.

## Code

- `src/car.js` builds the 190 SL, roof mechanism, interior and occupants.
- `src/scarf.js` animates two fabric strips in the local airflow.
- `src/weather.js` shares wind and rain drift with the road, ocean and vegetation.
- `src/reflections.js` and `src/shadows.js` handle the reflection scene and shadow cascades.
- `src/optics.js` adds depth effects, temporal reprojection and FXAA.
- `src/traffic.js` animates saloons and pedestrians.
- `src/vehicle.js`: driving physics (bicycle model, M121 torque curve, 4-speed gearbox)
- `src/souvenirs.js` and `src/badges.js` manage collectible trails and their artwork
- `src/ride.js` and `src/sierra.js` provide the guided camera and desert scenery
- `src/damage.js` and `src/debris.js` handle mechanical damage and loose parts
- `src/quality.js` adjusts rendering to device performance
- `src/tyres.js` renders spray, dust and smoke
- `src/world.js`: terrain, road loop, sea and collisions
- `src/scenery.js`: vegetation, villages, lavender, lighthouse, boats
- `src/sky.js` controls the sun, moon, clouds, lighting and stars
- `src/rain.js` renders the rain around the moving vehicle
- `src/reflections.js` captures the local environment and cockpit mirrors
- `src/audio.js`: engine sound and soundtrack
- `src/main.js`: renderer, post-processing, cameras, input and Atelier UI
- `src/hud.js`: replica instruments (rev counter, speedometer, oil and water gauges, glovebox
  clock), map gauge, and the dial faces used as 3D dashboard textures
- `src/body.js`: the sculpted body shell
- `src/palette.js`: the colour data

three.js is MIT licensed (`vendor/three/LICENSE`).

Surface textures in `tex/` are CC0 scans from [Poly Haven](https://polyhaven.com):
`sparse_grass`, `dry_ground_rocks`, `rock_face_03`, `coast_sand_01`,
`asphalt_04`, `yellow_plaster`, `ceramic_roof_01`, `yellow_stone_wall`,
`pine_bark`. The base textures use 512 px maps. The larger [asphalt scan](https://polyhaven.com/a/asphalt_04)
uses a brightness-adjusted 4096 px diffuse map, 2048 px OpenGL normal map and
1024 px roughness map. The FXAA shader and CSM modules come from Three.js r170.

The desktop materials in `tex/hd/` include higher-resolution ground, rock,
plaster, wall and roof maps from those scans. Additional CC0 assets from
[Poly Haven](https://polyhaven.com) include sky panoramas adapted from
`kloofendal_43d_clear_puresky` and `qwantani_sunset_puresky`, a pine
spray from `pine_tree_01` and a simplified mesh and maps from
`coast_land_rocks_02`.

The KTX2 loader and supporting modules come from three.js r170. The vendored
Basis Universal transcoder is distributed under the [Apache 2.0 license](vendor/three/addons/libs/basis/LICENSE).
`tools/neutral.py` takes the colour cast out of a surface scan, so the tints in the code decide the colour; run it on any new scan first.
Run `sh tools/textures.sh` with Basis Universal 1.16.3 to rebuild the 15 compressed
maps from the original JPGs. Colour maps use ETC1S and data maps use linear UASTC.

## People, light and landscape sources

- The driver and his passenger are original characters shaped from the
  [Human Base Meshes](https://www.blender.org/download/demo-files/) bundle by
  Blender Studio (CC0). `tools/people.py` poses, dresses and exports them; the
  game reads `tex/people/*.bin` through `src/people.js`. The passenger can be
  turned off in the garage.
- `src/gi.js` bakes horizon shading and bounced sunlight for the land when the
  game loads, and tints distant air by the direction of the sun.
- Roadside boulders, stones, shrubs and weeds (`tex/scans/`), and the tree
  leaves and bark (`tex/trees/`), are adapted from Poly Haven scans (CC0). The
  scripts that prepare them are in `tools/`.

- Traffic is three original 1950s body shapes generated in `src/saloons.js`.
- `src/finish.js` holds the lacquer, chrome, leather and tyre shading;
  `src/wreck.js` adds windscreen cracks, broken headlamps, steam and a bent
  wheel's wobble from the stored damage.

## Matching the car and the coast to photographs

- **Shape:** the model was rendered through the same camera position as a side and
  a front photograph of a 1957 car, its edges were drawn over the photo, and body,
  screen, lamps, grille, bumpers and trim were moved until the lines met.
  The remaining differences are a few centimetres at the tail lamps and exhaust.
- **Surface:** `patchSurround` in `src/finish.js` follows each reflected ray in the
  car's frame, so sills and bumpers mirror the dark road under the car and the
  bodywork beside them. Tyres are smooth crossplies with one thin white line.
- **Light:** sky, asphalt, soil, scrub and pine colours were measured from open
  street-level photographs of the Esterel, Cap Ferrat, Menton and the Luberon.
- **Leaves:** `tools/twigs.js` models twigs of pine, plane, olive and holm oak leaf by
  leaf; `tools/twigs.py` packs their colour and the direction of every leaf into
  `tex/trees/crown_atlas.webp` and `crown_n.webp`.
- **Shade, straw and lavender:** open shade is set from street photographs, where a shaded
  road keeps 10 to 20 % of the brightness of a sunlit one (`SKY_FILL` in `src/sky.js`).
  `strawTexture` in `src/pbr.js` draws the summer verge, and the grass blades and lavender
  bushes in `src/scenery.js` are modelled stem by stem near the car.
- **Maquis and shutters:** `plantMaquis` in `src/scenery.js` covers the hills with standing
  bushes; `louvred` and `glazed` draw the slatted shutters, lace curtains and old window
  glass. Brightness, colour and texture of each were set against the same pieces cut from
  street photographs.
- **Grit, stones and tiles:** `gritOn` in `src/pbr.js` keeps the chippings of the road one
  pixel fine along and across the view; loose stones lie on the verges, lavender rows end in
  flower heads (`lavenderHedge`), plaster follows each wall and roofs show their canal tiles.
  Chrome and paint mirror the ground where the ray really meets it.
- **Sea:** far out the wave faces mirror the blue sky above the horizon rather than its
  pale rim (`chop` in `src/world.js`), so the water ends in a dark, crisp line on a clear day.
- **Other cars:** period proportions, closed wheel wells and a floor, so each one throws a
  solid shadow (`src/saloons.js`).
- **Red coast:** banks near the sea are loose orange stone, drawn in the terrain shader
  (`scree` in `src/pbr.js`), and the boulders on them are porphyry, not limestone.
- **Walls, bark and poles:** `dryStone` and `rubble` in `src/scenery.js` lay the dry-stone
  walls block by block; `plateBark` in `src/pbr.js` draws the plated bark of old pines.
- **Walkers:** `tools/walkers.py` dresses and rigs the CC0 human meshes in 1950s summer
  clothes; `buildWalker` in `src/people.js` gives them their stride.
- `tools/realism_audit.py` measures brightness, colour and detail in game screenshots
  against a folder of photographs and lists the largest gaps first.

- Foliage keeps leaf-scale contrast at any distance (`FOLIAGE` in `src/pbr.js`), crowns are
  shaded as a whole, plane trees fork and shed their bark, and tens of thousands of shrubs
  cover the hills as cut-outs that turn into full bushes beside the car.

The photographs were used for measuring only and are not part of this repository.

## Reference photos

The body proportions (2.40 m wheelbase, short front and long rear overhang,
scuttle position, door cut, the long "eyebrow" blades, lamp heights) were
measured from these Wikimedia Commons photos, scaled to the wheelbase and
overlaid on orthographic renders of the model:

- `Mercedes-Benz_190_SL_(side-view).jpg`
- `Mercedes_R121_190SL_(1960)_LA_100kb.jpg`
- `Mercedes-Benz_190_SL.jpg`
- `190_SL_Frontansicht.jpg`
- `Mercedes_Benz_190SL_Roadster_front_20110611.jpg`
- `Mercedes_190_SL_rear_20080516.jpg`
- `Mercedes_Benz_190SL_Roadster_rear_20110611.jpg`

(Commons category *Mercedes-Benz W121 BII*.)

The outline was then fitted to the side, top, front and rear views of the
*Mercedes-Benz 190 SL (1960)* four-view drawing from getoutlines.com
(CC BY 4.0), calibrated to the 2.40 m wheelbase and 1.74 m width. The updated desktop mesh was checked against the
[190 SL Club specification sheet](https://190sl-club-italia.mercedes-benz-clubs.com/wp-content/uploads/sites/47/2017/10/Scheda-tecnica-190-SL-.pdf).
The intact model measures 4.290 m front to back and 1.740 m across the body.
Wheelbase is 2.400 m, with tracks of 1.430 m front and 1.475 m rear. The raised
roof reaches about 1.32 m. The shape and trim are photo-based approximations.
The [1957 side view](https://www.classicargarage.com/assets/images/8/mercedes-benz-190sl-1957-silver-02-14130bd8.jpg)
and [rear view](https://www.carola-daimler.de/_Resources/Persistent/f/a/8/4/fa8409776f3831d1a288ce8492b57accce01190d/Exterieur_Ansicht_004b-1200x801.jpg)
helped place the fender ridges, lights, trim and bumper corners.

The instruments and dashboard follow these Commons photos:

- `Mercedes_190_SL_1957_dashboard.jpg` (Palauenc05, CC BY-SA 4.0)
- `190_SL_Armaturenbrett.jpg` (Aida200400, CC BY-SA 3.0)
- `2007-07-15_Armaturenbrett_und_Lenkrad_eines_Mercedes-Benz_W_121_B_II_(190_SL)_IMG_3074.jpg`
  (Eckhard Henkel, CC BY-SA 3.0 DE)

## Loading per machine

`src/device.js` decides whether the machine is small (touch screen, four cores or fewer, 4 GB or less). Small machines load the compact WebP textures in `tex/lite` (built by `tools/lite.py`) and stream one 2K road map afterwards. The quality level that Auto settles on is remembered for the next visit. Only the shaders of the first view are compiled before the start; the rest are prepared while the menu is open. Add `?debug` to the address to see shader errors.
