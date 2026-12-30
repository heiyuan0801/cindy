import { Blocks, Braces, Check, CodeXml, FileText, Folder, Gamepad2, KeyRound, Layers, Palette, PenTool, Sparkles } from 'lucide-react';
import mark from '../../../../assets/openmo/mark.svg';

const scenes = [
  [FileText, CodeXml, Folder],
  [Braces, Palette, Check],
  [KeyRound, Blocks, Layers],
  [PenTool, Gamepad2, Sparkles],
] as const;

export function OpenMoIntroArtwork({ page }: { page: number }) {
  const icons = scenes[page] ?? scenes[0];
  const center = page === 0 ? 180 : 113;
  return (
    <svg className="openmo-intro-art" viewBox="0 0 520 360" fill="none" aria-hidden="true">
      <g stroke="currentColor" opacity=".12">
        {[100, 139, 178].map(radius => <circle key={radius} cx="260" cy={center} r={radius} />)}
      </g>
      {icons.map((Icon, i) => {
        const [x, y] = page === 0 ? [[102, 105], [426, 156], [166, 298]][i] : [122 + i * 138, 264];
        const size = page === 0 ? 54 : 82;
        return (
          <g key={i}>
            {page > 0 && (
              <path d={`M260 145 V164 Q260 188 ${x} 188 T${x} 235`} stroke="var(--accent)" strokeWidth="2" strokeDasharray="4 5" />
            )}
            <g transform={`translate(${x} ${y}) rotate(${page === 0 ? (i - 1) * 12 : 0})`}>
              <rect x={-size / 2} y={-size / 2} width={size} height={size} rx={size / 4} fill="var(--base)" stroke="var(--muted)" />
              <Icon x={-size / 4} y={-size / 4} width={size / 2} height={size / 2} strokeWidth={1.55} />
            </g>
          </g>
        );
      })}
      <g transform={`translate(260 ${center}) scale(${page === 0 ? 1 : 0.72})`}>
        <circle r="88" fill="var(--accent)" opacity=".22" />
        <circle r="81" fill="var(--base)" />
        <image href={mark} x="-76" y="-76" width="152" height="152" />
      </g>
      <g fill="var(--accent)">
        <circle cx="116" cy={center + 48} r="5" />
        <circle cx="372" cy={center - 58} r="6" />
        <circle cx="384" cy={center + 66} r="3" />
      </g>
    </svg>
  );
}
