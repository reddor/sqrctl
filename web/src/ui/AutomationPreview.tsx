export function AutomationPreview({ points, length, linear }: { points: { beat: number; values: number[] }[]; length: number; linear: boolean }) {
  if (!points.length || !Number.isFinite(length) || length <= 0) return null;
  const values = points.flatMap((p) => p.values.map(Number));
  if (!values.length || !values.every(Number.isFinite) || !points.every((p) => Number.isFinite(Number(p.beat)))) return null;
  const low = values.reduce((a, b) => Math.min(a, b), Infinity), high = values.reduce((a, b) => Math.max(a, b), -Infinity), span = high - low || 1;
  const x = (beat: number) => 12 + Math.max(0, Math.min(1, beat / length)) * 276;
  const y = (value: number) => 90 - (high === low ? 0.5 : (value - low) / span) * 76;
  return <figure className="automation-preview">
    <svg viewBox="0 0 300 104" role="img" aria-label={`${linear ? 'Linear' : 'Hold'} automation curve, ${points[0].values.length} channels, ${length} beats`}>
      {[14, 52, 90].map((at) => <path key={at} d={`M12 ${at}H288`} className="curve-grid" />)}
      {points[0].values.map((_, channel) => {
        let path = `M${x(Number(points[0].beat))} ${y(Number(points[0].values[channel]))}`;
        for (const p of points.slice(1)) path += linear ? ` L${x(Number(p.beat))} ${y(Number(p.values[channel]))}` : ` H${x(Number(p.beat))} V${y(Number(p.values[channel]))}`;
        path += ' H288';
        return <path key={channel} d={path} className="curve-line" style={{ stroke: channel % 2 ? 'var(--midi)' : 'var(--signal)' }} />;
      })}
    </svg>
    <figcaption><span>0 → {length} beats</span><span>{Number(low.toPrecision(4))} … {Number(high.toPrecision(4))}</span></figcaption>
  </figure>;
}
