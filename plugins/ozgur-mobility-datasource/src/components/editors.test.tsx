import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DataSourceSettings } from '@grafana/data';
import { BehaviorSubject } from 'rxjs';

import type { DataSource } from '../datasource';
import type { ConnectionStatus } from '../transport/MobilityConnection';
import type { MobilityDataSourceOptions, MobilityQuery } from '../types';
import { ATTRIBUTION_TEXT } from './Attribution';
import { ConfigEditor } from './ConfigEditor';
import { QueryEditor } from './QueryEditor';

// ---- Config Editor ---------------------------------------------------------------------------------

function settings(jsonData: MobilityDataSourceOptions = {}, readOnly = false) {
  return {
    id: 1,
    uid: 'u',
    orgId: 1,
    name: 'Urban Mobility',
    type: 'ozgur-mobility-datasource',
    typeName: '',
    typeLogoUrl: '',
    access: 'proxy',
    url: '',
    user: '',
    database: '',
    basicAuth: false,
    basicAuthUser: '',
    isDefault: false,
    withCredentials: false,
    readOnly,
    jsonData,
    secureJsonFields: {},
  } as unknown as DataSourceSettings<MobilityDataSourceOptions>;
}

function renderConfig(jsonData: MobilityDataSourceOptions = {}, readOnly = false) {
  const onOptionsChange = jest.fn();
  const view = render(<ConfigEditor options={settings(jsonData, readOnly)} onOptionsChange={onOptionsChange} />);
  return { onOptionsChange, ...view };
}

describe('ConfigEditor', () => {
  it('shows the attribution, the simulated-data notice and the default endpoint', () => {
    renderConfig();
    expect(screen.getByText(new RegExp(ATTRIBUTION_TEXT))).toBeInTheDocument();
    expect(screen.getByText('Simulated data, no fallback')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('ws://127.0.0.1:8080/v1/stream')).toHaveValue('');
  });

  it('updates the endpoint, and clearing it falls back to the default', () => {
    const { onOptionsChange } = renderConfig({ wsUrl: 'ws://127.0.0.1:9000/v1/stream' });
    const input = screen.getByLabelText(/^WebSocket endpoint/);
    fireEvent.change(input, { target: { value: 'ws://localhost:8080/v1/stream' } });
    expect(onOptionsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ jsonData: { wsUrl: 'ws://localhost:8080/v1/stream' } })
    );
    fireEvent.change(input, { target: { value: '' } });
    expect(onOptionsChange).toHaveBeenLastCalledWith(expect.objectContaining({ jsonData: { wsUrl: undefined } }));
  });

  it.each([
    ['http://127.0.0.1:8080/v1/stream', 'The endpoint must start with ws:// or wss://.'],
    ['nonsense', '"nonsense" is not a valid URL.'],
  ])('shows an inline error for %j', (wsUrl, message) => {
    renderConfig({ wsUrl });
    expect(screen.getByText(message)).toBeInTheDocument();
  });

  it('warns about unencrypted connections to other computers only', () => {
    const { rerender } = renderConfig({ wsUrl: 'ws://192.168.1.20:8080/v1/stream' });
    expect(screen.getByText('Unencrypted connection to another computer')).toBeInTheDocument();
    rerender(<ConfigEditor options={settings({ wsUrl: 'wss://example.org/v1/stream' })} onOptionsChange={jest.fn()} />);
    expect(screen.queryByText('Unencrypted connection to another computer')).not.toBeInTheDocument();
  });

  it('stores numbers and shows range errors', () => {
    const { onOptionsChange } = renderConfig({ connectTimeoutMs: 50 });
    expect(
      screen.getByText('Connection timeout must be a whole number between 1000 ms and 30000 ms.')
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Maximum reconnect attempts/), { target: { value: '5' } });
    expect(onOptionsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ jsonData: { connectTimeoutMs: 50, maxReconnectAttempts: 5 } })
    );
  });

  it('toggles automatic reconnection and disables the dependent fields', () => {
    const { onOptionsChange, rerender } = renderConfig();
    fireEvent.click(screen.getByLabelText(/^Reconnect automatically/));
    expect(onOptionsChange).toHaveBeenLastCalledWith(expect.objectContaining({ jsonData: { autoReconnect: false } }));
    rerender(<ConfigEditor options={settings({ autoReconnect: false })} onOptionsChange={onOptionsChange} />);
    expect(screen.getByLabelText(/^Maximum reconnect delay/)).toBeDisabled();
    expect(screen.getByLabelText(/^Maximum reconnect attempts/)).toBeDisabled();
  });

  it('is read-only for provisioned data sources', () => {
    renderConfig({}, true);
    expect(screen.getByLabelText(/^WebSocket endpoint/)).toBeDisabled();
  });
});

// ---- Query Editor ----------------------------------------------------------------------------------

const baseStatus: ConnectionStatus = {
  state: 'connected',
  attempt: 0,
  nextRetryAt: null,
  lastError: null,
  server: null,
  connectedAt: 1,
  malformedMessages: 0,
};

function renderQuery(query: Partial<MobilityQuery> = {}, status$ = new BehaviorSubject<ConnectionStatus>(baseStatus)) {
  const onChange = jest.fn();
  const onRunQuery = jest.fn();
  const datasource = { getConnection: () => ({ status$ }) } as unknown as DataSource;
  const view = render(
    <QueryEditor query={{ refId: 'A', ...query }} onChange={onChange} onRunQuery={onRunQuery} datasource={datasource} />
  );
  return { onChange, onRunQuery, status$, ...view };
}

describe('QueryEditor', () => {
  it('shows the attribution, defaults and connection status', () => {
    renderQuery();
    expect(screen.getByText(new RegExp(ATTRIBUTION_TEXT))).toBeInTheDocument();
    expect(screen.getByDisplayValue('All districts')).toBeInTheDocument();
    expect(screen.getByDisplayValue('All metrics (AI panel compatible)')).toBeInTheDocument();
    expect(screen.getByDisplayValue('5 s')).toBeInTheDocument();
    expect(screen.getByLabelText('Max rows')).toHaveValue(2000);
    expect(screen.getByTestId('mobility-connection-status')).toHaveTextContent('Connected');
  });

  it('shows how long Max rows keeps live updates, for the current interval and district', () => {
    // 2000 rows / 8 facilities = 250 updates x 5 s = 1250 s ≈ 21 min
    const { rerender, onChange, onRunQuery, status$ } = renderQuery();
    expect(screen.getByTestId('mobility-retention-hint')).toHaveTextContent('2000 rows ≈ 21 min of live updates');
    const datasource = { getConnection: () => ({ status$ }) } as unknown as DataSource;
    const show = (query: Partial<MobilityQuery>) =>
      rerender(
        <QueryEditor
          query={{ refId: 'A', ...query }}
          onChange={onChange}
          onRunQuery={onRunQuery}
          datasource={datasource}
        />
      );
    // One district = 2 facilities: 1000 updates x 1 s
    show({ district: 'Kadıköy', intervalMs: 1000 });
    expect(screen.getByTestId('mobility-retention-hint')).toHaveTextContent('2000 rows ≈ 17 min of live updates');
    show({ mode: 'snapshot' });
    expect(screen.queryByTestId('mobility-retention-hint')).not.toBeInTheDocument();
  });

  it('follows the live connection state', async () => {
    const { status$ } = renderQuery();
    act(() => status$.next({ ...baseStatus, state: 'reconnecting', attempt: 2, lastError: 'Connection lost.' }));
    await waitFor(() => expect(screen.getByTestId('mobility-connection-status')).toHaveTextContent('Reconnecting'));
    act(() => status$.next({ ...baseStatus, state: 'failed', lastError: 'Gave up.' }));
    await waitFor(() =>
      expect(screen.getByTestId('mobility-connection-status')).toHaveTextContent('Connection failed')
    );
  });

  it('shows an invalid-settings badge when the data source has no connection', () => {
    const datasource = { getConnection: () => null } as unknown as DataSource;
    render(<QueryEditor query={{ refId: 'A' }} onChange={jest.fn()} onRunQuery={jest.fn()} datasource={datasource} />);
    expect(screen.getByTestId('mobility-connection-status')).toHaveTextContent('Invalid settings');
  });

  it('warns that a single metric is not AI-panel compatible', () => {
    const { rerender } = renderQuery({ metric: 'pm25' });
    expect(screen.getByText('Not compatible with the Smart Parking AI panel')).toBeInTheDocument();
    rerender(
      <QueryEditor
        query={{ refId: 'A', metric: 'all' }}
        onChange={jest.fn()}
        onRunQuery={jest.fn()}
        datasource={{ getConnection: () => null } as unknown as DataSource}
      />
    );
    expect(screen.queryByText('Not compatible with the Smart Parking AI panel')).not.toBeInTheDocument();
  });

  it('switches to snapshot mode, runs the query and hides the interval', () => {
    const { onChange, onRunQuery, rerender } = renderQuery();
    fireEvent.click(screen.getByLabelText('Snapshot'));
    expect(onChange).toHaveBeenCalledWith({ refId: 'A', mode: 'snapshot' });
    expect(onRunQuery).toHaveBeenCalledTimes(1);
    rerender(
      <QueryEditor
        query={{ refId: 'A', mode: 'snapshot' }}
        onChange={onChange}
        onRunQuery={onRunQuery}
        datasource={{ getConnection: () => null } as unknown as DataSource}
      />
    );
    expect(screen.queryByDisplayValue('5 s')).not.toBeInTheDocument();
  });

  it('selects a district from the combobox', async () => {
    const { onChange, onRunQuery } = renderQuery();
    // jsdom has no layout, so the virtualised option list renders no rows: select with the keyboard.
    const input = screen.getByDisplayValue('All districts');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Lev' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ refId: 'A', district: 'Levent' });
    expect(onRunQuery).toHaveBeenCalledTimes(1);
  });

  it('selects a single metric from the combobox', async () => {
    const { onChange } = renderQuery();
    const input = screen.getByDisplayValue('All metrics (AI panel compatible)');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'PM2.5' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ refId: 'A', metric: 'pm25' }));
  });

  it('commits max rows with the Enter key', () => {
    const { onChange } = renderQuery();
    const input = screen.getByLabelText('Max rows');
    fireEvent.change(input, { target: { value: '3000' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith({ refId: 'A', maxRows: 3000 });
  });

  it('saves edits to an invalid query but does not run it until it is valid', () => {
    const { onChange, onRunQuery } = renderQuery({ intervalMs: 3000 });
    fireEvent.click(screen.getByLabelText('Live'));
    fireEvent.click(screen.getByLabelText('Snapshot'));
    expect(onChange).toHaveBeenCalledWith({ refId: 'A', intervalMs: 3000, mode: 'snapshot' });
    expect(onRunQuery).not.toHaveBeenCalled();
  });

  it('validates max rows and commits only valid values on blur', () => {
    const { onChange, onRunQuery } = renderQuery();
    const input = screen.getByLabelText('Max rows');
    fireEvent.change(input, { target: { value: '50' } });
    expect(screen.getByText('Enter a whole number between 100 and 10000.')).toBeInTheDocument();
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '500' } });
    expect(screen.queryByText('Enter a whole number between 100 and 10000.')).not.toBeInTheDocument();
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith({ refId: 'A', maxRows: 500 });
    expect(onRunQuery).toHaveBeenCalledTimes(1);
  });

  it('explains invalid stored queries instead of running them', () => {
    renderQuery({ intervalMs: 3000 });
    expect(screen.getByText('Invalid query')).toBeInTheDocument();
    expect(screen.getByText(/Update interval must be one of/)).toBeInTheDocument();
  });
});
