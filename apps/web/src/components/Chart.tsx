import { formatBaht } from '../lib/format';

/** กราฟแท่งแบบ SVG (ไม่พึ่งไลบรารีภายนอก) */
export function BarChart({ data, legend }: { data: { label: string; value: number; value2?: number }[]; legend: string[] }) {
  if (!data.length) return <p className="py-10 text-center text-slate-400">ยังไม่มีข้อมูล</p>;
  const max = Math.max(1, ...data.flatMap((d) => [d.value, d.value2 ?? 0]));
  const W = 720, H = 220, pad = 24;
  const bw = (W - pad * 2) / data.length;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H + 24}`} className="w-full" role="img" aria-label="กราฟยอดขาย">
        {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={pad} x2={W - pad} y1={H - (H - pad) * f} y2={H - (H - pad) * f} stroke="#e2e8f0" />)}
        {data.map((d, i) => {
          const h = ((H - pad) * Math.max(0, d.value)) / max;
          const h2 = d.value2 !== undefined ? ((H - pad) * Math.max(0, d.value2)) / max : 0;
          const x = pad + i * bw;
          return (
            <g key={i}>
              <rect x={x + bw * 0.1} y={H - h} width={bw * (d.value2 !== undefined ? 0.4 : 0.8)} height={h} fill="#059669" rx={2}><title>{`${d.label}: ฿${formatBaht(d.value)}`}</title></rect>
              {d.value2 !== undefined && <rect x={x + bw * 0.5} y={H - h2} width={bw * 0.4} height={h2} fill="#f59e0b" rx={2}><title>{`${d.label}: ฿${formatBaht(d.value2)}`}</title></rect>}
              {(data.length <= 15 || i % Math.ceil(data.length / 15) === 0) && <text x={x + bw / 2} y={H + 16} fontSize={11} textAnchor="middle" fill="#64748b">{d.label}</text>}
            </g>
          );
        })}
      </svg>
      <div className="flex gap-4 text-xs text-slate-600">
        <span><span className="mr-1 inline-block h-2 w-3 bg-emerald-600" />{legend[0]}</span>
        {legend[1] && <span><span className="mr-1 inline-block h-2 w-3 bg-amber-500" />{legend[1]}</span>}
      </div>
    </div>
  );
}
