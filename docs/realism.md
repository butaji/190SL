# How close is each object to a photograph?

Every object is measured against photographs, 0 to 100. The next one to work on
is the one at the top.

- **Score**: colour (the spread of lightness and hue), texture (contrast at four
  sizes of detail) and, for the car, outline (edges that coincide, with the
  camera worked out from the photo). They are multiplied, so one bad part
  cannot hide behind the others.
- **Real photo**: what a *different* photograph of the same kind of object
  scores by the same rule. 100 is only reached by the very same picture; at or
  above this number the measure can no longer tell the game from a photo, though
  an eye still may.
- **RICE** = Reach (share of the picture) x Impact (gap to the photo score, plus
  ten) x Confidence (number of photos) / Effort.
- Differences of one or two points are noise from lining the pictures up.
- **First**: the score when measuring began, by the same rule.

- **Geometric mean**, under the table, is the headline: one bad object pulls it
  down more than one good object lifts it. Read it against the same mean for
  real photographs, not against 100.
- The cabin rows were added later. Their **First** is the version before the
  cabin was rebuilt, measured with the same cameras and trim colours.
- The sample boxes on the pines were redrawn when the crowns changed shape,
  since the old ones had begun to take in open sky.
- Traffic is hidden while measuring. One wall sample had caught the sea and was
  moved; the starting score of the walls was taken again with it.
- Palms were added to the game late, so their first score is their first
  finished version. Photographs of other palm species are not used for the bark.
- A score for shape was tried and dropped: it could not tell a rock that looked
  like fur from one that looked like rock. Shape is judged by eye.
- The new palms stood in front of some samples of grass, bushes, pines, clouds
  and sea. Those samples were moved, and their first scores taken again with
  the new places; the table published with version `palms1` was wrong there.
- Plane trees, olives, lavender and limestone joined the table with photographs
  from iNaturalist and Panoramax. Single plants are compared at the same framing.
  Lavender was changed before it was first scored.

**Light.** Shade against sun on the same road, in linear light, median of six
photographs: brightness 0.16, red 0.84, blue 1.17. The game had 0.06, 0.68 and
1.68; it now has 0.14, 0.85 and 1.28.

**Ceiling.** The same photograph scored against itself, with the frame moved by a
quarter (scenery) or 5 % (car), gives 85 and 84. Above that the score measures
where the camera stood, not realism.

The list of every object, scored or not, is in [inventory.md](inventory.md).

**Same car, same trim.** Since `tops1` the car's photo views are rendered with an
empty car, the photographed car's leather and, for the soft top, its navy cloth:
the photographed cars are parked and empty. Windscreen and soft top are scored
with what stands behind them, a brick wall in the photographs and a hedge in the
game, so their numbers say little about the parts: clearer glass lowered the
windscreen's score, because more of the hedge shows through it.

Note on the sea: a reading of 74-75 between versions was a sailing boat inside the
measured crop, not better water. The honest value is about 64.

Note on night: the headlamp profile lives in `src/headlamps.js` and must load first.
The shadow library keeps its own copy of the lighting code; patched any later, the
profile reached only 3 of 205 shader programs. Also let the eye settle after a night
view before measuring a day one, or the picture reads too bright.

| # | Object | Score | Real photo | Colour | Texture | Outline | Reach % | Conf. | Effort | RICE | First |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | asphalt | **79** | 79 | 85 | 73 | - | 22 | 0.90 | 1 | 202 | 79 |
| 2 | clear sky | **74** | 70 | 76 | 72 | - | 20 | 0.90 | 1 | 111 | 74 |
| 3 | bushes | **76** | 76 | 75 | 77 | - | 11 | 0.90 | 3 | 34 | 73 |
| 4 | pine crowns | **71** | 77 | 71 | 71 | - | 7 | 0.90 | 3 | 33 | 70 |
| 5 | gravel verge | **70** | 72 | 65 | 75 | - | 5 | 0.90 | 2 | 27 | 64 |
| 6 | car: tail lamp | **61** | 60 | 63 | 83 | 50 | 3 | 0.85 | 1 | 25 | 62 |
| 7 | car: door and flank | **63** | 66 | 57 | 81 | 60 | 5 | 0.90 | 3 | 19 | 61 |
| 8 | car: windscreen | **52** | 52 | 38 | 52 | 64 | 4 | 0.90 | 2 | 19 | 55 |
| 9 | palm trunks | **74** | 88 | 77 | 72 | - | 1 | 0.70 | 1 | 17 | 61 |
| 10 | cabin: steering wheel | **72** | 71 | 74 | 86 | 63 | 4 | 0.85 | 2 | 15 | 67 |
| 11 | cabin: dials | **66** | 67 | 76 | 79 | 55 | 3 | 0.90 | 2 | 15 | 64 |
| 12 | car: rear wing | **69** | 71 | 66 | 81 | 66 | 5 | 0.70 | 3 | 14 | 66 |
| 13 | car: cabin seen from outside | **61** | 60 | 57 | 68 | 59 | 5 | 0.85 | 3 | 14 | 63 |
| 14 | cabin: inside mirror | **45** | 49 | 43 | 56 | 43 | 1 | 0.90 | 1 | 13 | 47 |
| 15 | stone walls | **67** | 64 | 62 | 74 | - | 4 | 0.90 | 2 | 12 | 46 |
| 16 | cabin: dash roll and hood | **67** | 63 | 64 | 83 | 62 | 5 | 0.90 | 2 | 12 | 65 |
| 17 | car: stone guard and sill | **64** | 66 | 69 | 86 | 52 | 1 | 0.90 | 1 | 11 | 58 |
| 18 | sea | **64** | 60 | 64 | 63 | - | 4 | 0.90 | 2 | 11 | 59 |
| 19 | plane crowns | **64** | 59 | 54 | 76 | - | 4 | 0.90 | 2 | 10 | 58 |
| 20 | dry grass | **75** | 69 | 76 | 74 | - | 6 | 0.90 | 3 | 8 | 70 |
| 21 | car: bonnet | **63** | 57 | 58 | 67 | 66 | 6 | 0.90 | 3 | 7 | 65 |
| 22 | cypress | **71** | 69 | 72 | 70 | - | 2 | 0.90 | 2 | 7 | 73 |
| 23 | car: boot lid and badge | **67** | 60 | 65 | 87 | 60 | 6 | 0.70 | 2 | 7 | 67 |
| 24 | car: soft top | **59** | 60 | 47 | 79 | 58 | 2 | 0.55 | 2 | 6 | 57 |
| 25 | car: rear wheel | **73** | 68 | 73 | 82 | 70 | 3 | 0.90 | 2 | 6 | 71 |
| 26 | car: front wheel | **74** | 69 | 77 | 81 | 69 | 3 | 0.90 | 2 | 6 | 76 |
| 27 | house fronts | **64** | 61 | 63 | 66 | - | 3 | 0.90 | 3 | 6 | 65 |
| 28 | lavender plants | **76** | 77 | 65 | 88 | - | 1 | 0.90 | 2 | 5 | 79 |
| 29 | plane bark | **80** | 76 | 71 | 91 | - | 1 | 0.90 | 1 | 5 | 75 |
| 30 | cabin: gear lever and floor | **58** | 59 | 73 | 76 | 43 | 1 | 0.85 | 2 | 5 | 46 |
| 31 | rock and red earth | **73** | 53 | 72 | 75 | - | 5 | 0.90 | 2 | 4 | 64 |
| 32 | car: rear bumper | **71** | 60 | 73 | 87 | 64 | 5 | 0.85 | 2 | 4 | 71 |
| 33 | far hillsides | **71** | 62 | 62 | 82 | - | 7 | 0.90 | 3 | 4 | 69 |
| 34 | clouds | **66** | 53 | 60 | 74 | - | 7 | 0.90 | 3 | 4 | 68 |
| 35 | cabin: dash panel, radio and clock | **69** | 61 | 75 | 79 | 61 | 4 | 0.90 | 2 | 4 | 66 |
| 36 | limestone cliffs | **78** | 69 | 82 | 74 | - | 4 | 0.90 | 2 | 4 | 59 |
| 37 | cabin: door trim | **54** | 48 | 54 | 64 | 51 | 2 | 0.85 | 2 | 3 | 41 |
| 38 | olive trees | **79** | 73 | 86 | 73 | - | 2 | 0.90 | 2 | 3 | 74 |
| 39 | car: front indicator | **64** | 56 | 72 | 79 | 52 | 1 | 0.90 | 1 | 2 | 61 |
| 40 | cabin: seats | **58** | 45 | 62 | 70 | 50 | 4 | 0.85 | 3 | 2 | 53 |
| 41 | car: front wing | **71** | 61 | 70 | 75 | 70 | 4 | 0.85 | 3 | 2 | 74 |
| 42 | palm crowns | **75** | 60 | 69 | 80 | - | 2 | 0.90 | 2 | 2 | 74 |
| 43 | car: headlamp | **68** | 52 | 72 | 79 | 61 | 2 | 0.90 | 2 | 2 | 66 |
| 44 | car: front bumper | **71** | 57 | 67 | 83 | 69 | 2 | 0.90 | 2 | 2 | 70 |
| 45 | car: front overrider | **62** | 51 | 69 | 83 | 50 | 1 | 0.90 | 1 | 2 | 61 |
| 46 | car: grille and star | **74** | 59 | 79 | 81 | 69 | 2 | 0.90 | 3 | 1 | 71 |

Overall, weighted by reach: **69.9**
Geometric mean of all 46 objects: **67.4**. When measuring began: 64.0. A different real photograph by the same rule: 62.8.