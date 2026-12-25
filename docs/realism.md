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

Note on the car views: until version `lens1` the sun stood at one fixed hour, often on
the wrong side of the car compared with the photograph. Each view now has its own
place and hour, so that the sun comes from where it did in the photograph, and the
tyres are white-walled or black as photographed. Car scores before and after this
change cannot be compared: right light also shows faults that shade used to hide.

| # | Object | Score | Real photo | Colour | Texture | Outline | Reach % | Conf. | Effort | RICE | First |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | asphalt | **79** | 79 | 85 | 73 | - | 22 | 0.90 | 1 | 202 | 79 |
| 2 | clear sky | **74** | 70 | 76 | 72 | - | 20 | 0.90 | 1 | 111 | 74 |
| 3 | bushes | **76** | 76 | 75 | 77 | - | 11 | 0.90 | 3 | 34 | 73 |
| 4 | pine crowns | **71** | 77 | 71 | 71 | - | 7 | 0.90 | 3 | 33 | 70 |
| 5 | gravel verge | **70** | 72 | 65 | 75 | - | 5 | 0.90 | 2 | 27 | 64 |
| 6 | car: door and flank | **63** | 65 | 63 | 71 | 60 | 5 | 0.90 | 3 | 19 | 61 |
| 7 | car: cabin seen from outside | **58** | 61 | 54 | 65 | 60 | 5 | 0.85 | 3 | 17 | 63 |
| 8 | palm trunks | **74** | 88 | 77 | 72 | - | 1 | 0.70 | 1 | 17 | 61 |
| 9 | car: windscreen | **52** | 52 | 39 | 52 | 65 | 4 | 0.90 | 2 | 17 | 55 |
| 10 | car: tail lamp | **64** | 61 | 71 | 91 | 50 | 3 | 0.85 | 1 | 16 | 62 |
| 11 | cabin: steering wheel | **71** | 71 | 74 | 84 | 63 | 4 | 0.85 | 2 | 16 | 67 |
| 12 | cabin: dials | **66** | 67 | 76 | 80 | 55 | 3 | 0.90 | 2 | 15 | 64 |
| 13 | cabin: dash roll and hood | **67** | 63 | 65 | 80 | 61 | 5 | 0.90 | 2 | 14 | 65 |
| 14 | car: boot lid and badge | **64** | 61 | 63 | 73 | 61 | 6 | 0.70 | 2 | 14 | 67 |
| 15 | cabin: inside mirror | **45** | 49 | 43 | 55 | 44 | 1 | 0.90 | 1 | 13 | 47 |
| 16 | car: rear wing | **67** | 67 | 63 | 76 | 65 | 5 | 0.70 | 3 | 12 | 66 |
| 17 | stone walls | **67** | 64 | 62 | 74 | - | 4 | 0.90 | 2 | 12 | 46 |
| 18 | sea | **64** | 60 | 64 | 63 | - | 4 | 0.90 | 2 | 11 | 59 |
| 19 | car: bonnet | **61** | 57 | 55 | 58 | 70 | 6 | 0.90 | 3 | 10 | 65 |
| 20 | plane crowns | **64** | 59 | 54 | 76 | - | 4 | 0.90 | 2 | 10 | 58 |
| 21 | car: soft top | **55** | 61 | 45 | 56 | 62 | 2 | 0.55 | 2 | 9 | 57 |
| 22 | dry grass | **75** | 69 | 76 | 74 | - | 6 | 0.90 | 3 | 8 | 70 |
| 23 | cypress | **71** | 69 | 72 | 70 | - | 2 | 0.90 | 2 | 7 | 73 |
| 24 | car: rear wheel | **74** | 69 | 76 | 85 | 68 | 3 | 0.90 | 2 | 6 | 71 |
| 25 | house fronts | **64** | 61 | 63 | 66 | - | 3 | 0.90 | 3 | 6 | 65 |
| 26 | car: stone guard and sill | **64** | 60 | 70 | 86 | 52 | 1 | 0.90 | 1 | 5 | 58 |
| 27 | car: front wheel | **74** | 68 | 75 | 83 | 70 | 3 | 0.90 | 2 | 5 | 76 |
| 28 | car: front indicator | **60** | 56 | 62 | 67 | 54 | 1 | 0.90 | 1 | 5 | 61 |
| 29 | lavender plants | **76** | 77 | 65 | 88 | - | 1 | 0.90 | 2 | 5 | 79 |
| 30 | cabin: dash panel, radio and clock | **69** | 61 | 73 | 79 | 61 | 4 | 0.90 | 2 | 5 | 66 |
| 31 | plane bark | **80** | 76 | 71 | 91 | - | 1 | 0.90 | 1 | 5 | 75 |
| 32 | rock and red earth | **73** | 53 | 72 | 75 | - | 5 | 0.90 | 2 | 4 | 64 |
| 33 | car: rear bumper | **71** | 61 | 76 | 81 | 63 | 5 | 0.85 | 2 | 4 | 71 |
| 34 | far hillsides | **71** | 62 | 62 | 82 | - | 7 | 0.90 | 3 | 4 | 69 |
| 35 | clouds | **66** | 53 | 60 | 74 | - | 7 | 0.90 | 3 | 4 | 68 |
| 36 | cabin: gear lever and floor | **59** | 59 | 74 | 76 | 45 | 1 | 0.85 | 2 | 4 | 46 |
| 37 | car: front overrider | **62** | 57 | 71 | 82 | 49 | 1 | 0.90 | 1 | 4 | 61 |
| 38 | limestone cliffs | **78** | 69 | 82 | 74 | - | 4 | 0.90 | 2 | 4 | 59 |
| 39 | olive trees | **79** | 73 | 86 | 73 | - | 2 | 0.90 | 2 | 3 | 74 |
| 40 | cabin: seats | **60** | 45 | 68 | 72 | 52 | 4 | 0.85 | 3 | 2 | 53 |
| 41 | car: front wing | **71** | 62 | 72 | 76 | 69 | 4 | 0.85 | 3 | 2 | 74 |
| 42 | palm crowns | **75** | 60 | 69 | 80 | - | 2 | 0.90 | 2 | 2 | 74 |
| 43 | car: headlamp | **66** | 56 | 67 | 78 | 60 | 2 | 0.90 | 2 | 2 | 66 |
| 44 | car: front bumper | **73** | 59 | 72 | 79 | 71 | 2 | 0.90 | 2 | 2 | 70 |
| 45 | cabin: door trim | **57** | 48 | 60 | 69 | 52 | 2 | 0.85 | 2 | 2 | 41 |
| 46 | car: grille and star | **70** | 60 | 77 | 73 | 66 | 2 | 0.90 | 3 | 1 | 71 |

Overall, weighted by reach: **69.7**
Geometric mean of all 46 objects: **67.2**. When measuring began: 64.0. A different real photograph by the same rule: 62.9.