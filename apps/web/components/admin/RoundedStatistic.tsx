import { Statistic, type StatisticProps } from "antd";
import { roundToDecimals } from "@/lib/roundToDecimals";

/** antd's Statistic cuts the extra decimals off (180.9599… shows 180.95). This one rounds them first. */
export default function RoundedStatistic(props: StatisticProps) {
  const { value, precision } = props;
  const shown = typeof value === "number" && typeof precision === "number" ? roundToDecimals(value, precision) : value;
  return <Statistic {...props} value={shown} />;
}
