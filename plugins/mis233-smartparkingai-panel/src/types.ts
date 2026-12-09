export type AIModelMode = 'ensemble' | 'holt-winters' | 'ridge-regression';
export type VisualThemeMode = 'emerald' | 'ocean' | 'amber';
export type ForecastHorizon = 15 | 30 | 60;

export interface SmartParkingOptions {
  developerName: string;
  warningThreshold: number;
  criticalThreshold: number;
  forecastHorizon: ForecastHorizon;
  aiModelMode: AIModelMode;
  visualTheme: VisualThemeMode;
  showBenchmarkTable: boolean;
  enableDemoMode?: boolean;
}

export interface ParkingRecord {
  time: number;
  district: string;
  lotName: string;
  occupancyRate: number;
  trafficDensity: number | null;
  pm25: number | null;
  cruisingMinutes: number | null;
}

export interface ModelMetrics {
  modelName: string;
  mae: number | null;
  rmse: number | null;
  mape: number | null;
  weight: number;
}

export interface ForecastPoint {
  stepMinutes: number;
  timestamp: number;
  holtWinters: number;
  ridgeRegression: number;
  ensemble: number;
  lowerBound: number;
  upperBound: number;
}

export interface LotAnalysis {
  district: string;
  lotName: string;
  latest: ParkingRecord;
  history: ParkingRecord[];
  trainingSamples: number;
  forecasts: ForecastPoint[];
  predictedEndOccupancy: number;
  trendDelta: number;
  metrics: {
    holtWinters: ModelMetrics;
    ridgeRegression: ModelMetrics;
  };
  status: 'optimal' | 'warning' | 'critical';
}

export interface EcoRoutingRecommendation {
  sourceLot: string;
  sourceDistrict: string;
  sourcePredictedOcc: number;
  targetLot: string;
  targetDistrict: string;
  targetPredictedOcc: number;
  savedCruisingMinutes: number;
  savedCo2Grams: number;
  pm25ExposureLevel: 'Low' | 'Moderate' | 'High' | 'Unknown';
  message: string;
}
