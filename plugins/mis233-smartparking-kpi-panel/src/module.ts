import { PanelPlugin } from "@grafana/data";
import { SimplePanel } from "./components/SimplePanel";
import { KpiPanelOptions } from "./types";

export const plugin = new PanelPlugin<KpiPanelOptions>(
  SimplePanel,
).setPanelOptions((builder) =>
  builder
    .addTextInput({
      path: "developerName",
      name: "Developer Signature Name",
      defaultValue: "Muhammet Furkan Yılmaz",
    })
    .addNumberInput({
      path: "fleetVehiclesPerHour",
      name: "Diverted Fleet Volume (Vehicles / Hour)",
      defaultValue: 120,
      settings: { min: 10, max: 2000, step: 10 },
    })
    .addBooleanSwitch({
      path: "enableDemoMode",
      name: "Enable Demo Data",
      description:
        "Show generated sample records when no valid parking data is returned.",
      defaultValue: false,
    })
    .addNumberInput({
      path: "warningThreshold",
      name: "Warning Occupancy Threshold (%)",
      defaultValue: 75,
      settings: { min: 40, max: 95, step: 1 },
    })
    .addNumberInput({
      path: "criticalThreshold",
      name: "Critical Occupancy Threshold (%)",
      defaultValue: 90,
      settings: { min: 50, max: 100, step: 1 },
    })
    .addSelect({
      path: "visualTheme",
      name: "UI Accent Theme",
      defaultValue: "ocean",
      settings: {
        options: [
          { value: "ocean", label: "Bosphorus Ocean Blue" },
          { value: "emerald", label: "Eco Emerald" },
          { value: "amber", label: "Traffic Amber" },
        ],
      },
    })
    .addBooleanSwitch({
      path: "showAlertBanner",
      name: "Show Critical Occupancy Banner",
      defaultValue: true,
    }),
);
