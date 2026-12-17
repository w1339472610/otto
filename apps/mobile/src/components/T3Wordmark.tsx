import type { ColorValue } from "react-native";
import { useGT } from "gt-react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);
const ThemedRect = withUniwind(Rect);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const gt = useGT();
  const aspectRatio = 76 / 68;
  return (
    <Svg
      accessibilityLabel={gt`Trima`}
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="26 30 76 68"
    >
      <ThemedPath
        d="M32 30H75.2C77.9 30 79.2 33.2 77.3 35.1L63.8 48.6C62.9 49.5 61.7 50 60.4 50H32C28.7 50 26 47.3 26 44V36C26 32.7 28.7 30 32 30Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
      <ThemedPath
        d="M92.6 30H96C99.3 30 102 32.7 102 36V44C102 47.3 99.3 50 96 50H76.8C74.1 50 72.8 46.8 74.7 44.9L87.5 32.1Q89.6 30 92.6 30Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
        fillOpacity={0.45}
      />
      <ThemedRect
        x={54}
        y={56}
        width={20}
        height={42}
        rx={6}
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
