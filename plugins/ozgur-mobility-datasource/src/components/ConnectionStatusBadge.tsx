import React, { useEffect, useState } from 'react';
import { Badge, type BadgeColor, type IconName } from '@grafana/ui';
import type { Observable } from 'rxjs';

import type { ConnectionState, ConnectionStatus } from '../transport/MobilityConnection';

const PRESENTATION: Record<ConnectionState, { text: string; color: BadgeColor; icon: IconName }> = {
  idle: { text: 'Not connected', color: 'darkgrey', icon: 'circle' },
  connecting: { text: 'Connecting', color: 'blue', icon: 'sync' },
  connected: { text: 'Connected', color: 'green', icon: 'check-circle' },
  reconnecting: { text: 'Reconnecting', color: 'orange', icon: 'exclamation-triangle' },
  failed: { text: 'Connection failed', color: 'red', icon: 'times-circle' },
};

export function describeStatus(status: ConnectionStatus): string {
  const parts: string[] = [];
  if (status.server !== null && status.state === 'connected') {
    parts.push(`Server ${status.server.serverVersion}, ${status.server.provenance} data.`);
  }
  if (status.state === 'idle') {
    parts.push('The connection opens when a query runs and closes when no query needs it.');
  }
  if (status.state === 'reconnecting') {
    parts.push(`Attempt ${status.attempt}.`);
  }
  if (status.lastError !== null && status.state !== 'connected') {
    parts.push(status.lastError);
  }
  if (status.malformedMessages > 0) {
    parts.push(`${status.malformedMessages} malformed server message(s) ignored.`);
  }
  return parts.join(' ');
}

interface Props {
  status$: Observable<ConnectionStatus> | null;
}

/** Live state of the data source's shared WebSocket connection. */
export function ConnectionStatusBadge({ status$ }: Props) {
  const [status, setStatus] = useState<ConnectionStatus | null>(null);

  useEffect(() => {
    if (status$ === null) {
      return undefined;
    }
    const subscription = status$.subscribe(setStatus);
    return () => subscription.unsubscribe();
  }, [status$]);

  if (status === null) {
    return <Badge text="Invalid settings" color="red" icon="times-circle" data-testid="mobility-connection-status" />;
  }
  const { text, color, icon } = PRESENTATION[status.state];
  const tooltip = describeStatus(status);
  return (
    <Badge
      text={text}
      color={color}
      icon={icon}
      tooltip={tooltip === '' ? undefined : tooltip}
      data-testid="mobility-connection-status"
    />
  );
}
