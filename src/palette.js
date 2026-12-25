// Mercedes-Benz 190 SL (W121 B II, 1955–1963) factory colours.
// Codes and names come from period colour charts and restoration references
// (190SL Group charts, K&K Manufacturing 190 SL paint list, Bechtel Classic).
// Hex values are on-screen approximations of the paint, not official values.
export const PAINTS = [
  { code: 'DB 040', name: 'Black', de: 'Schwarz', hex: '#0a0b0d', metal: false },
  { code: 'DB 050', name: 'White', de: 'Weiß', hex: '#ebe9e1', metal: false },
  { code: 'DB 158', name: 'White Grey', de: 'Weißgrau', hex: '#cfcec6', metal: false },
  { code: 'DB 608', name: 'Ivory', de: 'Elfenbein', hex: '#ddd6b6', metal: false },
  { code: 'DB 166', name: 'Blue Grey', de: 'Blaugrau', hex: '#64767c', metal: false },
  { code: 'DB 334', name: 'Light Blue', de: 'Hellblau', hex: '#447b96', metal: false },
  { code: 'DB 380', name: 'Dolphin Blue', de: 'Delphinblau', hex: '#5d7c92', metal: false },
  { code: 'DB 356', name: 'Light Blue Metallic', de: 'Hellblau-metallic', hex: '#4f7088', metal: true },
  { code: 'DB 180', name: 'Silver Grey Metallic', de: 'Silbergrau-metallic', hex: '#adaca9', metal: true },
  { code: 'DB 190', name: 'Graphite Grey', de: 'Graphitgrau', hex: '#50565f', metal: false },
  { code: 'DB 534', name: 'Fire Engine Red', de: 'Feuerwehrrot', hex: '#c81707', metal: false },
  { code: 'DB 543', name: 'Strawberry Red Metallic', de: 'Erdbeerrot-metallic', hex: '#ab2232', metal: true },
  { code: 'DB 213', name: 'Pearl Green', de: 'Perlgrün', hex: '#a3b49c', metal: false },
  { code: 'DB 274', name: 'Light Green Metallic', de: 'Hellgrün-metallic', hex: '#839183', metal: true, special: true },
  { code: 'DB 423', name: 'Dark Tobacco Brown', de: 'Dunkeltabakbraun', hex: '#47321f', metal: false, special: true },
  { code: 'DB 046', name: 'Tunis Beige', de: 'Tunisbeige', hex: '#a39784', metal: false },
];

// Leather hides offered on Mercedes of the period (1958-72 leather range).
export const LEATHERS = [
  { name: 'Red', code: '243', hex: '#d02421' },
  { name: 'Black', code: '240', hex: '#141313' },
  { name: 'Cognac', code: '250', hex: '#8b4a22' },
  { name: 'Bamboo', code: '249', hex: '#c9ad7e' },
  { name: 'Parchment', code: '254', hex: '#e1d4b5' },
  { name: 'Blue', code: '345', hex: '#2c3e5f' },
  { name: 'Green', code: '244', hex: '#2f4b36' },
  { name: 'Grey', code: '246', hex: '#6d6d69' },
  { name: 'Brown', code: '248', hex: '#4e3122' },
  { name: 'Maroon', code: '242', hex: '#5a1620' },
];

export const SOFTTOPS = [
  { name: 'Black canvas', hex: '#1b1b1c' },
  { name: 'Beige canvas', hex: '#b9a582' },
  { name: 'Grey canvas', hex: '#6f6e6a' },
  { name: 'Blue canvas', hex: '#26324a' },
];

export const HARDTOPS = [
  { name: 'Body colour', hex: null },
  { name: 'Black', hex: '#0a0b0d', metal: false },
  { name: 'Silver Grey', hex: '#adaca9', metal: true },
  { name: 'Ivory', hex: '#ddd6b6', metal: false },
];

export const WHEELS = [
  { name: 'Blackwall', white: false },
  { name: 'Whitewall', white: true },
];

export const PRESETS = [
  { name: 'Riviera classic', paint: 'DB 040', leather: 'Red', top: 'Beige canvas' },
  { name: 'Monte-Carlo', paint: 'DB 180', leather: 'Red', top: 'Black canvas' },
  { name: 'Lavande', paint: 'DB 334', leather: 'Parchment', top: 'Blue canvas' },
  { name: 'Croisette', paint: 'DB 050', leather: 'Cognac', top: 'Beige canvas' },
  { name: 'Tabac', paint: 'DB 423', leather: 'Bamboo', top: 'Beige canvas' },
  { name: 'Fraise', paint: 'DB 543', leather: 'Parchment', top: 'Black canvas' },
];
