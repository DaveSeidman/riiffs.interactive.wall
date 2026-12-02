// Person palette, shared by the browser views and the Node NDI renderer (no browser imports here).
// 12 distinct hues so crowds stay tellable apart; IDs past 12 reuse them.
export const PERSON_COLORS = [
  '#4fc3f7', '#ffb74d', '#ba68c8', '#81c784', '#f06292', '#fff176',
  '#4db6ac', '#ff8a65', '#7986cb', '#dce775', '#e57373', '#a1887f',
];
export const colorForId = (id) => (id == null ? '#9e9e9e' : PERSON_COLORS[(id - 1) % PERSON_COLORS.length]);
