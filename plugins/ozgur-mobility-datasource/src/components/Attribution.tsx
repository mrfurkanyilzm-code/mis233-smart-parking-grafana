import React from 'react';
import { Text } from '@grafana/ui';

export const ATTRIBUTION_TEXT = 'Developed by Özgür Keş';

/** Author attribution required in both editors (MIS 233 course requirement). */
export function Attribution() {
  return (
    <Text element="p" variant="bodySmall" color="secondary" data-testid="mobility-attribution">
      {ATTRIBUTION_TEXT} · MIS 233 Smart Parking &amp; Urban Mobility Intelligence
    </Text>
  );
}
