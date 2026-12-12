# 190 SL · La Route du Soleil

A browser driving game. You drive a 1955–63 Mercedes-Benz 190 SL (W121 BII) along an invented
stretch of the Côte d'Azur and Provence: coastal corniche, a hill village, lavender fields,
a lighthouse cape and a mountain col. The time of day runs while you drive, and an original
manouche-style jazz soundtrack plays. Built with three.js (vendored, r170) and nothing else.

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
| E or Shift / F or Ctrl | Gear up / down (manual) |
| X | Automatic / manual gearbox |
| [ ] | Time −/+ 1 hour |
| T | Day length |
| N / M | Next track / mute |
| B | Back on the road |
| G or Esc | Atelier (colour garage) |
| H | Hide the interface |

On phones and tablets, on-screen buttons appear. Drag with the mouse to look around.

The instruments can be used directly: drag the knob of the 24-hour dial to set the hour, click the
quarter dial in the bottom-right corner to change the day length, and use the radio's ivory
push-buttons for the roof, camera, headlights and music.

## Interface

The interface is styled like a period instrument panel: guilloché paper, condensed type and
engraved bezel dials with a lever needle. Its materials come from the 190 SL's cabin: ivory hubs
and push-buttons like the steering wheel, chrome trim, and accent arcs in the leather colour you
pick in the Atelier.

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

All music is generated live with the Web Audio API. Five original tunes in the style of French
gypsy jazz and musette: rhythm guitar "la pompe", upright bass, brushes, and a violin, accordion,
clarinet or guitar lead. No recordings or existing compositions are used.

## Code

- `src/car.js`: procedural 190 SL model, roof mechanism, interior and driver
- `src/vehicle.js`: driving physics (bicycle model, M121 torque curve, 4-speed gearbox)
- `src/world.js`: terrain, road loop, sea and collisions
- `src/scenery.js`: vegetation, villages, lavender, lighthouse, boats
- `src/sky.js`: sun and moon path, lighting keys, stars
- `src/audio.js`: engine sound and soundtrack
- `src/main.js`: renderer, post-processing, cameras, input and Atelier UI
- `src/hud.js`: instrument dials (speedometer, 24-hour dial), round map
- `src/body.js`: the sculpted body shell
- `src/palette.js`: the colour data

three.js is MIT licensed (`vendor/three/LICENSE`).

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
