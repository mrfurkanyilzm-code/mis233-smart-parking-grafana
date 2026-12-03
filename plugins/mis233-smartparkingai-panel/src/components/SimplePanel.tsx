import React, { useMemo, useState } from 'react';
import { PanelProps } from '@grafana/data';
import { SmartParkingOptions } from '../types';
import { analyzeParkingLots, buildEcoRecommendation, extractParkingRecords } from '../utils/aiEngine';
import { ForecastChart } from './ForecastChart';

interface Props extends PanelProps<SmartParkingOptions> {}

const THEME_PALETTE = {
  emerald: { accent: '#10b981', badgeBg: 'rgba(16, 185, 129, 0.14)', border: 'rgba(16, 185, 129, 0.35)' },
  ocean: { accent: '#38bdf8', badgeBg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(56, 189, 248, 0.35)' },
  amber: { accent: '#f59e0b', badgeBg: 'rgba(245, 158, 11, 0.14)', border: 'rgba(245, 158, 11, 0.35)' },
};

const formatTime = (timestamp: number, withSeconds = false): string =>
  new Date(timestamp).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
    hour12: false,
  });

export const SimplePanel: React.FC<Props> = ({ options, data, width, height, timeRange }) => {
  const [selectedDistrict, setSelectedDistrict] = useState<string>('All');
  const [selectedLotName, setSelectedLotName] = useState<string | null>(null);

  const palette = THEME_PALETTE[options.visualTheme ?? 'emerald'];
  const warningThreshold = options.warningThreshold ?? 75;
  const criticalThreshold = options.criticalThreshold ?? 90;
  const forecastHorizon = options.forecastHorizon ?? 30;
  const aiModelMode = options.aiModelMode ?? 'ensemble';
  const developerName = options.developerName?.trim() || 'Muhammet Furkan Yılmaz';
  const enableDemoMode = options.enableDemoMode ?? false;

  const extraction = useMemo(
    () => extractParkingRecords(data.series, enableDemoMode),
    [data.series, enableDemoMode]
  );
  const { records, isSimulated } = extraction;
  const rangeEndMs = timeRange.to.valueOf();
  const rawRangeEnd = timeRange.raw.to;
  const isHistorical =
    typeof rawRangeEnd === 'string'
      ? rawRangeEnd.trim().toLowerCase() !== 'now'
      : rangeEndMs < Date.now() - 60_000;
  const historicalLabel = isHistorical ? `Historical Snapshot (as of ${formatTime(rangeEndMs)})` : null;
  const staleLabel = extraction.isStale
    ? `Stale — last update ${formatTime(extraction.lastUpdateMs ?? Date.now(), true)}`
    : null;

  const allLots = useMemo(
    () => analyzeParkingLots(records, forecastHorizon, warningThreshold, criticalThreshold),
    [records, forecastHorizon, warningThreshold, criticalThreshold]
  );

  const districts = useMemo(() => ['All', ...Array.from(new Set(allLots.map((l) => l.district)))], [allLots]);

  const filteredLots = useMemo(
    () => (selectedDistrict === 'All' ? allLots : allLots.filter((l) => l.district === selectedDistrict)),
    [allLots, selectedDistrict]
  );

  const activeLot = useMemo(() => {
    if (filteredLots.length === 0) {
      return allLots[0];
    }
    return filteredLots.find((l) => l.lotName === selectedLotName) ?? filteredLots[0];
  }, [filteredLots, allLots, selectedLotName]);

  const ecoRec = useMemo(
    () => (activeLot ? buildEcoRecommendation(allLots, activeLot) : null),
    [allLots, activeLot]
  );

  if (!activeLot) {
    return (
      <div
        style={{
          width,
          height,
          boxSizing: 'border-box',
          padding: 16,
          background: '#0b1120',
          color: '#cbd5e1',
          fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
        }}
      >
        {staleLabel && <div style={{ color: '#fbbf24', marginBottom: 8 }}>{staleLabel}</div>}
        {historicalLabel && <div style={{ color: '#94a3b8', marginBottom: 8 }}>{historicalLabel}</div>}
        <strong>{isSimulated ? 'Demo data enabled' : 'Waiting for parking data'}</strong>
        <div style={{ marginTop: 6, fontSize: 12 }}>
          {isSimulated
            ? 'Generated sample records are being shown.'
            : 'No valid rows found. The query must return both district and occupancy_rate (or occupancy).'}
        </div>
      </div>
    );
  }

  const statusColor = (status: 'optimal' | 'warning' | 'critical'): string => {
    if (status === 'critical') {
      return '#ef4444';
    }
    if (status === 'warning') {
      return '#f59e0b';
    }
    return '#10b981';
  };

  const isCompact = height < 440;

  return (
    <div
      style={{
        width: `${width}px`,
        height: `${height}px`,
        overflowY: 'auto',
        padding: '12px 14px',
        boxSizing: 'border-box',
        background: '#0b1120',
        color: '#f1f5f9',
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          borderBottom: '1px solid rgba(148, 163, 184, 0.18)',
          paddingBottom: 8,
        }}
      >
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: '-0.01em' }}>
            Smart Parking AI &amp; Cruising Emission Forecaster
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>
            Client-Side ML ({aiModelMode.toUpperCase()}) • Horizon: +{forecastHorizon} min •{' '}
            <span style={{ color: isSimulated ? '#fbbf24' : '#34d399', fontWeight: 600 }}>
              {isSimulated ? 'Demo Data' : 'Connected to Live Data Source'}
            </span>
            {historicalLabel && <span> • {historicalLabel}</span>}
            {staleLabel && <span style={{ display: 'block', color: '#fbbf24' }}>{staleLabel}</span>}
          </div>
        </div>

        <div
          data-testid="student-signature-badge"
          style={{
            background: palette.badgeBg,
            border: `1px solid ${palette.border}`,
            color: palette.accent,
            padding: '5px 10px',
            borderRadius: 6,
            fontSize: 12,
            fontWeight: 700,
          }}
        >
          Developed by {developerName}
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <span style={{ fontSize: 11, color: '#94a3b8', marginRight: 4 }}>District Filter:</span>
        {districts.map((dist) => {
          const active = dist === selectedDistrict;
          return (
            <button
              key={dist}
              type="button"
              onClick={() => setSelectedDistrict(dist)}
              style={{
                background: active ? palette.accent : 'rgba(30, 41, 59, 0.85)',
                color: active ? '#041014' : '#cbd5e1',
                border: active ? `1px solid ${palette.accent}` : '1px solid rgba(148,163,184,0.22)',
                borderRadius: 5,
                padding: '3px 9px',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {dist}
            </button>
          );
        })}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(auto-fit, minmax(${width < 600 ? 155 : 190}px, 1fr))`,
          gap: 8,
        }}
      >
        {filteredLots.map((lot) => {
          const isSelected = lot.lotName === activeLot.lotName;
          const badgeCol = statusColor(lot.status);
          return (
            <div
              key={lot.lotName}
              onClick={() => setSelectedLotName(lot.lotName)}
              style={{
                background: isSelected ? 'rgba(30, 41, 59, 0.95)' : 'rgba(15, 23, 42, 0.8)',
                border: isSelected ? `1.5px solid ${palette.accent}` : '1px solid rgba(148, 163, 184, 0.16)',
                borderRadius: 8,
                padding: '8px 10px',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                <span style={{ color: '#94a3b8', fontWeight: 600 }}>{lot.district}</span>
                <span
                  style={{
                    color: badgeCol,
                    background: 'rgba(15,23,42,0.8)',
                    border: `1px solid ${badgeCol}`,
                    borderRadius: 4,
                    padding: '1px 5px',
                    fontSize: 10,
                    fontWeight: 700,
                    textTransform: 'uppercase',
                  }}
                >
                  {lot.status}
                </span>
              </div>
              <div style={{ fontSize: 12, fontWeight: 700, marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {lot.lotName}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 6 }}>
                <div>
                  <span style={{ fontSize: 18, fontWeight: 800 }}>{lot.latest.occupancyRate}%</span>
                  <span style={{ fontSize: 10, color: '#94a3b8', marginLeft: 4 }}>
                    {historicalLabel ?? 'now'}
                  </span>
                </div>
                <div style={{ fontSize: 11, fontWeight: 700, color: palette.accent }}>
                  → {lot.predictedEndOccupancy}% ({lot.trendDelta >= 0 ? `+${lot.trendDelta}` : lot.trendDelta}%)
                </div>
              </div>
              <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 4 }}>
                Traffic: {lot.latest.trafficDensity}% • PM2.5: {lot.latest.pm25} µg/m³ • Cruise: {lot.latest.cruisingMinutes}m
              </div>
            </div>
          );
        })}
      </div>

      <div
        style={{
          background: 'rgba(15, 23, 42, 0.85)',
          border: '1px solid rgba(148, 163, 184, 0.18)',
          borderRadius: 8,
          padding: '8px 10px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
          <div style={{ fontSize: 12, fontWeight: 700 }}>
            AI Occupancy Trajectory: <span style={{ color: palette.accent }}>{activeLot.lotName}</span>
          </div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            Hover chart nodes for CI bounds &amp; model breakdown
          </div>
        </div>
        <ForecastChart
          history={activeLot.history}
          forecasts={activeLot.forecasts}
          modelMode={aiModelMode}
          warningThreshold={warningThreshold}
          criticalThreshold={criticalThreshold}
          accentColor={palette.accent}
          width={Math.max(320, width - 52)}
          height={isCompact ? 165 : 205}
          anchorLabel={historicalLabel ?? 'Now'}
        />
      </div>

      {ecoRec && (
        <div
          style={{
            background: palette.badgeBg,
            border: `1px solid ${palette.border}`,
            borderRadius: 8,
            padding: '8px 12px',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: palette.accent }}>
              AI Eco-Routing &amp; Cruising Emission Advisor (PM2.5 Risk: {ecoRec.pm25ExposureLevel})
            </div>
            <div style={{ fontSize: 11.5, color: '#e2e8f0', marginTop: 2 }}>{ecoRec.message}</div>
          </div>
          {ecoRec.savedCruisingMinutes > 0 && (
            <div style={{ display: 'flex', gap: 12, fontSize: 11 }}>
              <div>
                <div style={{ color: '#94a3b8' }}>Time Saved</div>
                <div style={{ fontWeight: 800, color: '#34d399', fontSize: 13 }}>
                  {ecoRec.savedCruisingMinutes} min
                </div>
              </div>
              <div>
                <div style={{ color: '#94a3b8' }}>Estimated CO₂ Saved / Car (132 g/min)</div>
                <div style={{ fontWeight: 800, color: '#34d399', fontSize: 13 }}>{ecoRec.savedCo2Grams} g</div>
              </div>
            </div>
          )}
        </div>
      )}

      {(options.showBenchmarkTable ?? true) && (
        <div
          style={{
            background: 'rgba(15, 23, 42, 0.85)',
            border: '1px solid rgba(148, 163, 184, 0.18)',
            borderRadius: 8,
            padding: '8px 10px',
            fontSize: 11,
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 6, color: '#cbd5e1' }}>
            Live Walk-Forward Model Benchmark ({activeLot.lotName})
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.2)', color: '#94a3b8' }}>
                <th style={{ padding: '3px 4px' }}>Client-Side ML Model</th>
                <th style={{ padding: '3px 4px' }}>MAE (%)</th>
                <th style={{ padding: '3px 4px' }}>RMSE (%)</th>
                <th style={{ padding: '3px 4px' }}>MAPE (%)</th>
                <th style={{ padding: '3px 4px' }}>Ensemble Weight</th>
              </tr>
            </thead>
            <tbody>
              {[activeLot.metrics.holtWinters, activeLot.metrics.ridgeRegression, activeLot.metrics.ensemble].map((m) => (
                <tr key={m.modelName} style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)' }}>
                  <td style={{ padding: '4px', fontWeight: m.modelName.includes('Ensemble') ? 700 : 500, color: m.modelName.includes('Ensemble') ? palette.accent : '#e2e8f0' }}>
                    {m.modelName}
                  </td>
                  <td style={{ padding: '4px' }}>{m.mae}</td>
                  <td style={{ padding: '4px' }}>{m.rmse}</td>
                  <td style={{ padding: '4px' }}>{m.mape}%</td>
                  <td style={{ padding: '4px' }}>{Math.round(m.weight * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
