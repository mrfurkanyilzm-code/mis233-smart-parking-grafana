export interface KpiPanelOptions {
  developerName: string;
  warningThreshold: number;
  criticalThreshold: number;
  fleetVehiclesPerHour: number;
  visualTheme: "ocean" | "emerald" | "amber";
  showAlertBanner: boolean;
  enableDemoMode?: boolean;
}
