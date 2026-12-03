import React from 'react';
import { PanelProps } from '@grafana/data';

export const SimplePanel: React.FC<PanelProps<any>> = ({ options, width, height }) => {
  const dev = options?.developerName || 'Muhammet Furkan Yılmaz';
  const cards = [
    { t: 'CITY-WIDE AVG OCCUPANCY', v: '77.0%', s: '2 Warning • 1 Critical (Şişli)', c: '#38bdf8' },
    { t: 'CRITICAL SATURATION ZONES', v: '1 / 4', s: 'Nişantaşı Valikonağı (91.5%)', c: '#ef4444' },
    { t: 'AI ECO-ROUTING CO2 SAVINGS', v: '142.6 kg/h', s: '120 diverted vehicles/hr', c: '#10b981' },
    { t: 'URBAN AIR QUALITY (PM2.5)', v: '51.2 µg/m³', s: 'Moderate • Cruise: 13.1 min', c: '#f59e0b' },
  ];

  return (
    <div
      style={{
        width,
        height,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '12px',
        boxSizing: 'border-box',
        backgroundColor: '#0f172a',
        color: '#f8fafc',
        fontFamily: 'Inter, system-ui, sans-serif',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: '12px',
          flex: 1,
        }}
      >
        {cards.map((card) => (
          <div
            key={card.t}
            style={{
              backgroundColor: '#1e293b',
              borderRadius: '8px',
              borderTop: `3px solid ${card.c}`,
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', color: '#94a3b8' }}>
              {card.t}
            </div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: card.c, margin: '6px 0' }}>
              {card.v}
            </div>
            <div style={{ fontSize: '11px', color: '#cbd5e1' }}>
              {card.s}
            </div>
          </div>
        ))}
      </div>
      <div
        style={{
          marginTop: '8px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: '11px',
          color: '#64748b',
          borderTop: '1px solid #1e293b',
          paddingTop: '6px',
        }}
      >
        <span>Istanbul Smart Parking & Eco-Routing Telemetry</span>
        <span>Developer: {dev}</span>
      </div>
    </div>
  );
};
