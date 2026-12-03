# Screenshots and demonstration video

This guide explains how to capture the screenshots and the short demonstration video for the course
submission. Every screenshot and every second of the video must show the real system running on your
computer. Do not edit values into images, and do not reuse a screenshot for a step it does not show.
The data is simulated; say so in the video.

## 1. Preparation (about 5 minutes)

1. Build both components and start them, as described in the [README](../README.md#installation-and-start-up):

   ```bash
   cd ~/Projects/mis233-smart-parking-grafana
   (cd ws-server && npm ci && npm run build)
   (cd plugins/ozgur-mobility-datasource && npm ci && npm run build)
   docker compose -f docker-compose.yml -f ~/Projects/mis233-local.yml up -d
   ```

2. Open **two Terminal windows**:
   - Window A: `cd ~/Projects/mis233-smart-parking-grafana/ws-server && npm start`. Leave it visible:
     the connection and subscription log lines are part of the demonstration.
   - Window B: for `curl -s http://127.0.0.1:8080/healthz`.
3. Browser: open <http://127.0.0.1:3000> in a clean window with a zoom of 100 % or 110 %. Close
   unrelated tabs and hide bookmarks. Do not show other personal information.
4. Optionally import [examples/smart-parking-dashboard.json](examples/smart-parking-dashboard.json)
   (**Dashboards → New → Import**) and build the AI panel (see [TEAMMATE_INTEGRATION.md](TEAMMATE_INTEGRATION.md)).
5. Do a dry run once, then restart the server so the log starts clean.

## 2. Capturing on macOS

| Task                          | Shortcut                                                                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Screenshot of a selected area | **Cmd + Shift + 4**, then drag                                                                                                                                         |
| Screenshot of one window      | **Cmd + Shift + 4**, then **Space**, then click the window                                                                                                             |
| Screen recording and options  | **Cmd + Shift + 5** → _Record Selected Portion_ or _Record Entire Screen_ → _Options_: choose the microphone for narration, the save location, and _Show Mouse Clicks_ |
| Stop a recording              | the stop button in the menu bar, or **Cmd + Control + Esc**                                                                                                            |

Recordings are saved as `.mov`. QuickTime Player can trim them (**Edit → Trim**) and export at 1080p
(**File → Export As → 1080p**). Use a resolution where text is readable (1440 × 900 or larger) and keep
the video short, about 4–6 minutes.

## 3. Demo script

The order follows the twelve acceptance criteria of the project brief. Say each point while showing it.

| #   | Criterion                          | What to do                                                                                                                                                                     | What the viewer sees                                                                                                                                        |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Plugin loaded                      | **Connections → Data sources → Add new data source**, search "Urban Mobility"                                                                                                  | The plugin with its logo                                                                                                                                    |
| 2   | Full name visible                  | Open the data source settings; later, the query editor                                                                                                                         | "Developed by Özgür Keş" in both editors                                                                                                                    |
| 3   | Save & test checks the real server | Click **Save & test**                                                                                                                                                          | Success with server version, protocol `urban-mobility.v1`, contract 1.0.0, 8 facilities, 4 districts, "simulated", round trip; Terminal A logs a connection |
| 4   | WebSocket connection               | Optional: browser developer tools (**Cmd + Option + I**) → _Network_ → _WS_ → the `/v1/stream` connection → _Messages_                                                         | `hello`, `subscribe`, `history`, `observations` messages                                                                                                    |
| 5   | Live observations reach Grafana    | Open the imported dashboard, or a new panel with the Table visualisation and the default query, time range _Last 15 minutes_                                                   | Rows update every 5 s; badge _Connected_                                                                                                                    |
| 6   | District filtering                 | Set District to _Kadıköy_                                                                                                                                                      | Only Kadıköy facilities remain                                                                                                                              |
| 7   | All seven fields                   | Show the table header                                                                                                                                                          | `time`, `district`, `lot_name`, `occupancy_rate`, `traffic_density`, `pm25`, `cruising_minutes`                                                             |
| 8   | Numeric visualisation              | Time series panel with Metric _Parking occupancy_ and the transformation _Partition by values_ on `lot_name`                                                                   | One line per facility, in percent                                                                                                                           |
| 9   | Failures handled transparently     | Press **Ctrl + C** in Terminal A                                                                                                                                               | Badge _Reconnecting_; panel warning "Stale data: connection lost …"; the last data stays visible                                                            |
| 10  | Recovery                           | `npm start` in Terminal A                                                                                                                                                      | Badge _Connected_ after a few seconds; the warning disappears; new rows arrive                                                                              |
| 11  | Clean-up after unsubscribing       | Run `curl -s http://127.0.0.1:8080/healthz` in Terminal B, close the panel or switch to Snapshot, wait about 10 s, run it again                                                | `liveSubscriptions` decreases, then `clients` reaches 0; Terminal A logs `subscription_removed` and, about 10 s later, `client_disconnected`                |
| 12  | AI panel contract intact           | Show the AI panel (if built) on the same query with **Metric = All metrics**; otherwise show the table's seven fields and mention the parser check in [TESTING.md](TESTING.md) | The panel's facility cards and forecasts, or the contract fields                                                                                            |

Close the video with a sentence on the limitations: simulated data, local development service, no
alerting support.

### Suggested narration (short)

> "This is the Urban Mobility WebSocket data source, developed by Özgür Keş. A Node.js server streams
> simulated parking, traffic and PM2.5 observations for four Istanbul areas. The values are simulated,
> not real sensor data. The plugin connects from the browser over a real WebSocket, …"

## 4. Screenshots to include

| File name (suggestion)      | Content                                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `01-config-attribution.png` | Config editor with the attribution and the simulated-data notice                                            |
| `02-save-test-success.png`  | Successful Save & test                                                                                      |
| `03-save-test-failure.png`  | Save & test with the server stopped                                                                         |
| `04-query-editor.png`       | Query editor with defaults, status badge and retention hint                                                 |
| `05-table-live.png`         | Table with the seven fields                                                                                 |
| `06-timeseries-per-lot.png` | Time series, one line per facility                                                                          |
| `07-stale-warning.png`      | Panel warning while the server is stopped                                                                   |
| `08-light-theme.png`        | One view in the light theme (**Profile → Preferences → Interface theme**, or add `&theme=light` to the URL) |
| `09-ai-panel.png`           | AI panel with this data source (once it is built)                                                           |

Screenshots from the development phases, captured from the real system, are already in
[evidence](evidence/README.md). They may be reused only for what they actually show.

## 5. Checklist before submitting

- [ ] Every screenshot and the video come from the current build.
- [ ] "Developed by Özgür Keş" is readable in the video.
- [ ] Simulated data is mentioned explicitly.
- [ ] No passwords, tokens, personal e-mail or unrelated browser tabs are visible.
- [ ] The video shows a real server stop and restart, not a cut.
- [ ] The video is short and its text is readable at 1080p.
