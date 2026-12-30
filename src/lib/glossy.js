// The glossy blue look from the button mockup, shared by every blue control
// (the "on" chips in the editor, the BPM pill and the Time pill).

// Deep blue at the top fading to cyan, with a soft cyan glow near the bottom.
export const GLOSSY_BG = [
  'radial-gradient(ellipse 48% 33% at 50% 80%, rgba(202,255,255,0.85) 0%, rgba(166,251,255,0.56) 55%, rgba(156,252,255,0) 100%)',
  'linear-gradient(180deg, #0800CE 0%, #0039F4 25%, #008CF5 53%, #04D5FB 83%, #14F7FB 100%)',
].join(', ');

// The same look in red, for the Record button: dark red at the top fading to a
// bright coral, with a soft pink glow near the bottom.
export const GLOSSY_RED_BG = [
  'radial-gradient(ellipse 48% 33% at 50% 80%, rgba(255,214,206,0.85) 0%, rgba(255,170,160,0.56) 55%, rgba(255,160,150,0) 100%)',
  'linear-gradient(180deg, #6E0000 0%, #B00000 25%, #E5161A 53%, #FF5A4D 83%, #FF8A7A 100%)',
].join(', ');

// The pill itself: black outline, black text.
export const glossyPill = {
  position: 'relative',
  overflow: 'hidden',
  background: GLOSSY_BG,
  border: '1px solid #000000',
  borderRadius: 999,
  color: '#000000',
  boxShadow: '0 1px 3px rgba(0,0,0,0.6)',
  transition: 'transform 0.15s ease, box-shadow 0.15s ease, filter 0.15s ease',
};

// Hover on a glossy pill: a little brighter, lifted, with a blue glow.
export const glossyHover = {
  filter: 'brightness(1.1)',
  boxShadow: '0 0 14px rgba(79,173,250,0.55), 0 1px 3px rgba(0,0,0,0.6)',
  transform: 'translateY(-2px)',
};

// The white highlight across the top half. Put it inside the pill as an empty
// <span>, and give the pill's other contents position: 'relative' so they sit on top.
export const glossyShine = {
  position: 'absolute',
  top: 2,
  left: 6,
  right: 6,
  height: '48%',
  borderRadius: 999,
  background: 'linear-gradient(180deg, rgba(255,255,255,0.75) 0%, rgba(255,255,255,0.12) 100%)',
  pointerEvents: 'none',
};

// Dark panel that sits softly on the grey page (top bar, editor header, stems
// area): a gentle top-to-bottom gradient instead of flat black, a faint highlight
// along the top edge, a soft shadow underneath, and a see-through border instead
// of a bright one.
export const PANEL = {
  background: 'linear-gradient(180deg, #262626 0%, #1a1a1a 100%)',
  border: '1px solid rgba(255,255,255,0.12)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08), 0 6px 18px rgba(0,0,0,0.3)',
};
