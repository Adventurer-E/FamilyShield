import { useEffect, useState } from 'react';

const W = 390;
const H = 844;
const BEZEL = 12;

/** Scale the two phones to fit the screen (projector or laptop). */
function useScale() {
  const fit = () => Math.min(1.25, (window.innerHeight - 48) / (H + 2 * BEZEL), (window.innerWidth - 96) / (2 * (W + 2 * BEZEL)));
  const [scale, setScale] = useState(fit);
  useEffect(() => {
    const onResize = () => setScale(fit());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return scale;
}

/** Two phones side by side for presenting: each is the real app, signed in as its own person. */
export function StagePage() {
  const scale = useScale();
  return (
    <div className="stage2">
      {['1', '2'].map((n) => (
        <div key={n} className="stage2-slot" style={{ width: (W + 2 * BEZEL) * scale, height: (H + 2 * BEZEL) * scale }}>
          <div className="stage2-phone" style={{ transform: `scale(${scale})` }}>
            <iframe title={`Phone ${n}`} src={`./app?phone=${n}`} width={W} height={H} />
          </div>
        </div>
      ))}
    </div>
  );
}
