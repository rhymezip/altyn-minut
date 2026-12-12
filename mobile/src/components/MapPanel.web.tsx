import { Text, View } from 'react-native';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import { distanceM } from '../core/geo';
import { MARKER_STYLE, type MapPanelProps } from './mapTypes';

/**
 * Web preview has no native map: a schematic "radar" centred on the first point,
 * with every other point placed by its real bearing and distance.
 */
export function MapPanel({ points, height = 260 }: MapPanelProps) {
  if (points.length === 0) return null;
  const center = points[0].position;
  const W = 340;
  const H = height;
  const rel = points.map((p) => {
    const dx = distanceM(center, { lat: center.lat, lng: p.position.lng }) * Math.sign(p.position.lng - center.lng);
    const dy = distanceM(center, { lat: p.position.lat, lng: center.lng }) * Math.sign(p.position.lat - center.lat);
    return { p, dx, dy };
  });
  const maxD = Math.max(300, ...rel.map((r) => Math.hypot(r.dx, r.dy)));
  const scale = (Math.min(W, H) / 2 - 28) / maxD;
  const ring = Math.round(maxD / 2 / 100) * 100 || 100;

  return (
    <View style={{ height, borderRadius: 16, overflow: 'hidden', backgroundColor: '#EEF2F7', alignItems: 'center' }}>
      <Svg width={W} height={H} accessibilityLabel="map">
        <Circle cx={W / 2} cy={H / 2} r={ring * scale} stroke="#CBD5E1" fill="none" />
        <Circle cx={W / 2} cy={H / 2} r={ring * 2 * scale} stroke="#CBD5E1" fill="none" />
        <Line x1={W / 2} y1={8} x2={W / 2} y2={H - 8} stroke="#E2E8F0" />
        <Line x1={8} y1={H / 2} x2={W - 8} y2={H / 2} stroke="#E2E8F0" />
        <SvgText x={W / 2 + ring * scale + 4} y={H / 2 - 4} fontSize={10} fill="#64748B">
          {`${ring} m`}
        </SvgText>
        {rel.map(({ p, dx, dy }) => {
          const s = MARKER_STYLE[p.kind];
          const x = W / 2 + dx * scale;
          const y = H / 2 - dy * scale;
          return (
            <Circle key={p.id} cx={x} cy={y} r={11} fill={s.color} stroke="#FFFFFF" strokeWidth={2} />
          );
        })}
        {rel.map(({ p, dx, dy }) => (
          <SvgText key={`${p.id}-l`} x={W / 2 + dx * scale + 14} y={H / 2 - dy * scale + 4} fontSize={11} fill="#0F172A">
            {p.label}
          </SvgText>
        ))}
      </Svg>
      <Text style={{ position: 'absolute', bottom: 6, right: 10, fontSize: 10, color: '#64748B' }}>schematic (web preview)</Text>
    </View>
  );
}
