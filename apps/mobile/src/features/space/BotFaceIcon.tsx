import type { BotAvatarShape } from "@t3tools/contracts";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";

import { useControlTheme } from "../../components/ui/useControlTheme";

export function BotFaceIcon(props: {
  readonly shape?: BotAvatarShape | null;
  readonly size?: number;
  readonly color?: string;
  readonly eyeColor?: string;
}) {
  const { colors } = useControlTheme();
  const size = props.size ?? 20;
  const fill = props.color ?? colors["--color-foreground"];
  const eyes = props.eyeColor ?? colors["--color-screen"];
  const shape = props.shape ?? "squircle";

  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      {shape === "bot" ? (
        <>
          <Rect x={6} y={8} width={24} height={21} rx={7} fill={fill} />
          <Line
            x1={18}
            y1={8}
            x2={18}
            y2={4}
            stroke={fill}
            strokeWidth={2.4}
            strokeLinecap="round"
          />
        </>
      ) : shape === "cat" ? (
        <Path
          d="M7 16 L10 6 L15 11 Q18 10 21 11 L26 6 L29 16 Q31 28 18 29 Q5 28 7 16 Z"
          fill={fill}
        />
      ) : shape === "orb" || shape === "blob" || shape === "capsule" ? (
        <Circle cx={18} cy={18} r={12.5} fill={fill} />
      ) : shape === "ghost" ? (
        <Path
          d="M7 18 C7 10 12 6 18 6 C24 6 29 10 29 18 L29 29 L24 26 L18 29 L12 26 L7 29 Z"
          fill={fill}
        />
      ) : (
        <Rect x={6} y={6} width={24} height={24} rx={9} fill={fill} />
      )}
      <Circle cx={14} cy={18.5} r={2.1} fill={eyes} />
      <Circle cx={22} cy={18.5} r={2.1} fill={eyes} />
    </Svg>
  );
}

export function SpaceChannelIcon(props: { readonly size?: number; readonly color?: string }) {
  const { colors } = useControlTheme();
  const size = props.size ?? 16;
  const stroke = props.color ?? colors["--color-foreground"];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 9H20M4 15H20M10 3L8 21M16 3L14 21"
        stroke={stroke}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
