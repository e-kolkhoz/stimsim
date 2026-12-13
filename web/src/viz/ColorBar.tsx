import { useMemo } from 'react';
import { useStore } from '../ui/store';
import { colorMapFor, displayScale, nodeScalarValues, sampleScalars, unitLabel } from './valueMapping';
import { LUTS } from './colormaps';

export function ColorBar() {
  const display = useStore((s) => s.display);
  const montage = useStore((s) => s.montage);
  const values = useStore((s) => s.result.nodeValues);
  const cortexSamples = useStore((s) => s.result.cortexSamples);
  const en = useStore((s) => s.result.surfaceEn);
  const nNodes = useStore((s) => (s.model ? s.model.nodes.length / 3 : 0));
  const cmap = colorMapFor(display.component);
  const { grad, lo, hi } = useMemo(() => {
    const lut = LUTS[cmap];
    const stops: string[] = [];
    for (let i = 0; i < 256; i += 8) {
      stops.push(`rgb(${lut[i * 3]},${lut[i * 3 + 1]},${lut[i * 3 + 2]})`);
    }
    stops.push(`rgb(${lut[255 * 3]},${lut[255 * 3 + 1]},${lut[255 * 3 + 2]})`);
    const tissues = useStore.getState().model?.manifest.tissues;
    let scalar: Float32Array | undefined;
    if (cortexSamples && tissues) scalar = sampleScalars(cortexSamples, 5, montage, display, tissues);
    else if (values && nNodes) {
      const gmSigma = tissues?.find((t) => t.role === 'gm')?.sigma ?? 0.33;
      scalar = nodeScalarValues(values, en, nNodes, montage, display, gmSigma);
    }
    if (!scalar) return { grad: stops.join(','), lo: 0, hi: 1 };
    const scale = displayScale(scalar, display);
    if (display.component === 'dc_signed') return { grad: stops.join(','), lo: -scale, hi: scale };
    return { grad: stops.join(','), lo: 0, hi: scale };
  }, [values, cortexSamples, en, nNodes, montage, display, cmap]);
  return (
    <div className="colorbar">
      <div className="bar" style={{ background: `linear-gradient(to top, ${grad})` }} />
      <div className="ticks">
        <span>{hi.toPrecision(3)}</span>
        <span className="unit">{unitLabel(display)}</span>
        <span>{lo.toPrecision(3)}</span>
      </div>
    </div>
  );
}
