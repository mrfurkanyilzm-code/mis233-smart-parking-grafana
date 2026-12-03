import React, { useState } from 'react';
import { AIModelMode, ForecastPoint, ParkingRecord } from '../types';

interface ForecastChartProps {
  history: ParkingRecord[];
  forecasts: ForecastPoint[];
  modelMode: AIModelMode;
  warningThreshold: number;
  criticalThreshold: number;
  accentColor: string;
  width: number;
  height: number;
  anchorLabel?: string;
}

export const ForecastChart: React.FC<ForecastChartProps> = ({
  history,
  forecasts,
  modelMode,
  warningThreshold,
  criticalThreshold,
  accentColor,
  width,
  height,
  anchorLabel = 'Now',
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const chartWidth = Math.max(320, width);
  const chartHeight = Math.max(165, height);
  const padLeft = 38;
  const padRight = 18;
  const padTop = 16;
  const padBottom = 26;
  const innerW = chartWidth - padLeft - padRight;
  const innerH = chartHeight - padTop - padBottom;

  const totalPoints = history.length + forecasts.length;
  const getX = (idx: number): number => {
    if (totalPoints <= 1) {
      return padLeft;
    }
    return padLeft + (idx / (totalPoints - 1)) * innerW;
  };
  const getY = (val: number): number => {
    const clamped = Math.max(0, Math.min(100, val));
    return padTop + innerH - (clamped / 100) * innerH;
  };

  const getForecastValue = (fp: ForecastPoint): number => {
    if (modelMode === 'holt-winters') {
      return fp.holtWinters;
    }
    if (modelMode === 'ridge-regression') {
      return fp.ridgeRegression;
    }
    return fp.ensemble;
  };

  const historyPath = history
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(pt.occupancyRate).toFixed(1)}`)
    .join(' ');

  const lastHistIdx = Math.max(0, history.length - 1);
  const lastHistVal = history[lastHistIdx]?.occupancyRate ?? 50;

  const forecastPointsWithAnchor = [
    { x: getX(lastHistIdx), y: getY(lastHistVal), upper: getY(lastHistVal), lower: getY(lastHistVal) },
    ...forecasts.map((fp, idx) => {
      const x = getX(history.length + idx);
      return {
        x,
        y: getY(getForecastValue(fp)),
        upper: getY(fp.upperBound),
        lower: getY(fp.lowerBound),
      };
    }),
  ];

  const forecastPath = forecastPointsWithAnchor
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');

  const confidenceAreaPath =
    forecastPointsWithAnchor.length > 1
      ? [
          ...forecastPointsWithAnchor.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.upper.toFixed(1)}`),
          ...[...forecastPointsWithAnchor]
            .reverse()
            .map((pt) => `L ${pt.x.toFixed(1)} ${pt.lower.toFixed(1)}`),
          'Z',
        ].join(' ')
      : '';

  const splitX = getX(lastHistIdx);

  const allNodes = [
    ...history.map((h, idx) => ({
      idx,
      x: getX(idx),
      y: getY(h.occupancyRate),
      label: new Date(h.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      value: h.occupancyRate,
      isForecast: false,
      detail: `Traffic: ${h.trafficDensity}% | PM2.5: ${h.pm25}`,
    })),
    ...forecasts.map((f, idx) => {
      const globalIdx = history.length + idx;
      const val = getForecastValue(f);
      return {
        idx: globalIdx,
        x: getX(globalIdx),
        y: getY(val),
        label: `+${f.stepMinutes}m AI`,
        value: val,
        isForecast: true,
        detail: `HW: ${f.holtWinters}% | Ridge: ${f.ridgeRegression}% | 95% CI: [${f.lowerBound}-${f.upperBound}%]`,
      };
    }),
  ];

  const activeNode = hoveredIdx !== null ? allNodes[hoveredIdx] : null;

  return (
    <div style={{ position: 'relative', width: '100%', userSelect: 'none' }}>
      <svg width="100%" height={chartHeight} viewBox={`0 0 ${chartWidth} ${chartHeight}`}>
        {[0, 25, 50, 75, 100].map((tick) => (
          <g key={tick}>
            <line
              x1={padLeft}
              y1={getY(tick)}
              x2={chartWidth - padRight}
              y2={getY(tick)}
              stroke="rgba(255,255,255,0.08)"
              strokeDasharray="3,3"
            />
            <text x={padLeft - 6} y={getY(tick) + 3} fontSize="10" fill="#8e99a4" textAnchor="end">
              {tick}%
            </text>
          </g>
        ))}

        <line
          x1={padLeft}
          y1={getY(warningThreshold)}
          x2={chartWidth - padRight}
          y2={getY(warningThreshold)}
          stroke="#f59e0b"
          strokeOpacity={0.55}
          strokeDasharray="4,4"
        />
        <line
          x1={padLeft}
          y1={getY(criticalThreshold)}
          x2={chartWidth - padRight}
          y2={getY(criticalThreshold)}
          stroke="#ef4444"
          strokeOpacity={0.65}
          strokeDasharray="4,4"
        />

        <line
          x1={splitX}
          y1={padTop}
          x2={splitX}
          y2={chartHeight - padBottom}
          stroke="rgba(255,255,255,0.22)"
          strokeDasharray="2,2"
        />
        <text x={splitX + 6} y={padTop + 11} fontSize="10" fill={accentColor} fontWeight="600">
          AI Forecast Horizon →
        </text>

        {confidenceAreaPath && <path d={confidenceAreaPath} fill={accentColor} fillOpacity={0.16} />}
        {historyPath && <path d={historyPath} fill="none" stroke="#94a3b8" strokeWidth={2.2} />}
        {forecastPath && (
          <path d={forecastPath} fill="none" stroke={accentColor} strokeWidth={2.6} strokeDasharray="5,3" />
        )}

        {allNodes.map((node) => (
          <g key={node.idx}>
            <circle
              cx={node.x}
              cy={node.y}
              r={hoveredIdx === node.idx ? 5.5 : 3.2}
              fill={node.isForecast ? accentColor : '#e2e8f0'}
              stroke="#0f172a"
              strokeWidth={1.2}
            />
            <rect
              x={node.x - 8}
              y={padTop}
              width={16}
              height={innerH}
              fill="transparent"
              style={{ cursor: 'crosshair' }}
              onMouseEnter={() => setHoveredIdx(node.idx)}
              onMouseLeave={() => setHoveredIdx(null)}
            />
          </g>
        ))}

        {allNodes.length > 0 && (
          <>
            <text x={padLeft} y={chartHeight - 6} fontSize="10" fill="#8e99a4">
              {allNodes[0].label}
            </text>
            <text x={splitX} y={chartHeight - 6} fontSize="10" fill="#cbd5e1" textAnchor="middle">
              {anchorLabel}
            </text>
            <text x={chartWidth - padRight} y={chartHeight - 6} fontSize="10" fill={accentColor} textAnchor="end">
              {allNodes[allNodes.length - 1].label}
            </text>
          </>
        )}
      </svg>

      {activeNode && (
        <div
          style={{
            position: 'absolute',
            top: 6,
            right: 12,
            background: 'rgba(15, 23, 42, 0.94)',
            border: `1px solid ${accentColor}`,
            borderRadius: 6,
            padding: '6px 10px',
            fontSize: 11,
            color: '#f8fafc',
            pointerEvents: 'none',
            zIndex: 10,
          }}
        >
          <div style={{ fontWeight: 700, color: accentColor }}>
            {activeNode.label}: {activeNode.value}% Occupancy
          </div>
          <div style={{ color: '#cbd5e1', marginTop: 2 }}>{activeNode.detail}</div>
        </div>
      )}
    </div>
  );
};
