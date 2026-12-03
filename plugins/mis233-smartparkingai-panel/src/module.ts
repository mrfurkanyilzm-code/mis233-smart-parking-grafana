import { PanelPlugin } from '@grafana/data';
import { SmartParkingOptions } from './types';
import { SimplePanel } from './components/SimplePanel';

export const plugin = new PanelPlugin<SmartParkingOptions>(SimplePanel).setPanelOptions((builder) => {
  return builder
    .addTextInput({
      path: 'developerName',
      name: 'Developer Signature Name',
      description: 'Student full name displayed inside the panel UI (required by MIS 233)',
      defaultValue: 'Muhammet Furkan Yılmaz',
    })
    .addRadio({
      path: 'aiModelMode',
      name: 'Client-Side AI Forecasting Model',
      defaultValue: 'ensemble',
      settings: {
        options: [
          { value: 'ensemble', label: 'Adaptive Ensemble (Recommended)' },
          { value: 'holt-winters', label: 'Holt-Winters Trend' },
          { value: 'ridge-regression', label: 'Multivariate Ridge' },
        ],
      },
    })
    .addRadio({
      path: 'forecastHorizon',
      name: 'Prediction Horizon (Minutes)',
      defaultValue: 30,
      settings: {
        options: [
          { value: 15, label: '+15 min' },
          { value: 30, label: '+30 min' },
          { value: 60, label: '+60 min' },
        ],
      },
    })
    .addNumberInput({
      path: 'warningThreshold',
      name: 'Warning Occupancy Threshold (%)',
      defaultValue: 75,
      settings: { min: 40, max: 95, step: 1 },
    })
    .addNumberInput({
      path: 'criticalThreshold',
      name: 'Critical Occupancy Threshold (%)',
      defaultValue: 90,
      settings: { min: 50, max: 100, step: 1 },
    })
    .addSelect({
      path: 'visualTheme',
      name: 'UI Accent Theme',
      defaultValue: 'emerald',
      settings: {
        options: [
          { value: 'emerald', label: 'Eco Emerald' },
          { value: 'ocean', label: 'Bosphorus Ocean Blue' },
          { value: 'amber', label: 'Traffic Amber' },
        ],
      },
    })
    .addBooleanSwitch({
      path: 'showBenchmarkTable',
      name: 'Show Live Walk-Forward ML Benchmark',
      defaultValue: true,
    })
    .addBooleanSwitch({
      path: 'enableDemoMode',
      name: 'Enable Demo Data',
      description: 'Show generated sample records when no valid parking data is returned.',
      defaultValue: false,
    });
});
