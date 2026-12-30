import bubbleImg from '../assets/bubble.png';

// The glossy bubble picture (src/assets/bubble.png), recolored to `color`.
// A layer of the color sits on top with mixBlendMode 'color', which keeps the
// picture's light and shadow (shine, clouds, sparkles) but swaps its blue for
// the given color. Used for the colored dot next to each stem's name.
export default function Bubble({ color, size = 22, style }) {
  return (
    <span aria-hidden="true" style={{ ...styles.ball, width: size, height: size, ...style }}>
      <span style={{ ...styles.tint, background: color }} />
    </span>
  );
}

const styles = {
  ball: {
    position: 'relative',
    display: 'inline-block',
    flexShrink: 0,
    borderRadius: '50%',
    overflow: 'hidden',
    isolation: 'isolate', // the color layer blends only with this bubble, not the page behind
    background: `url(${bubbleImg}) center / cover no-repeat`,
    boxShadow: '0 1px 3px rgba(0,0,0,0.5)',
  },
  tint: {
    position: 'absolute',
    inset: 0,
    borderRadius: '50%',
    mixBlendMode: 'color',
  },
};
