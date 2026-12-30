// Fonts. DISPLAY_FONT (condensed, squared) is used for all text across the app.
// BODY_FONT is the plain system font, kept for the controls bar, the stem toolbar,
// the right-click menu and the ruler. Google Fonts is loaded the first time this
// file is imported, so no other setup is needed.
export const DISPLAY_FONT = "'Saira Condensed', 'Arial Narrow', system-ui, sans-serif";
export const BODY_FONT = 'system-ui, sans-serif';
// From the button mockup: LABEL_FONT (wide, techno) for the labels on the glossy
// pills (BPM, TIME, SAVE); WIDE_FONT (Saira at normal width) for Undo.
export const LABEL_FONT = "'Zen Dots', system-ui, sans-serif";
export const WIDE_FONT = "'Saira', system-ui, sans-serif";

const FONT_URL =
  'https://fonts.googleapis.com/css2?family=Saira+Condensed:wght@400;500;600;700&family=Saira:wght@500;600&family=Zen+Dots&display=swap';

if (typeof document !== 'undefined' && !document.getElementById('display-font-link')) {
  const link = document.createElement('link');
  link.id = 'display-font-link';
  link.rel = 'stylesheet';
  link.href = FONT_URL;
  document.head.appendChild(link);

  // Page-wide default. Form controls don't inherit fonts by themselves, so they
  // are listed too. (Inline fontFamily in a component still wins over this.)
  const style = document.createElement('style');
  style.id = 'display-font-style';
  style.textContent = `html body, html button, html input, html select, html textarea {
    font-family: ${DISPLAY_FONT};
    letter-spacing: 0.01em;
  }`;
  document.head.appendChild(style);
}
