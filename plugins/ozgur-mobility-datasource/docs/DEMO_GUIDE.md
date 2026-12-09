# Submission, screenshots and demonstration video

This guide lists the instructor's submission requirements, explains how to capture the screenshots,
and plans the team's demonstration video. Every screenshot and every second of the video must show the
real system running on your computer. Do not edit values into images, and do not reuse a screenshot
for a step it does not show. The data is simulated; say so in the video.

## 1. Submission requirements

Taken from the instructor's assignment document. The table shows where each one is met for the data
source and the WebSocket server; Furkan's panels and the team's root README are covered by Furkan.

| Requirement                                                                      | Where it is met                                                                                                                                                                                   | Status          |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Demonstration video of **1–2 minutes**                                           | Team video, at most 120 seconds: [section 4](#4-team-video-plan-at-most-120-seconds)                                                                                                              | To record       |
| README with installation and run instructions                                    | [Plugin README](../README.md#installation-and-start-up), [ws-server README](../../../ws-server/README.md)                                                                                         | Done            |
| Screenshot showing the plugin working and the developer's name                   | [final-evidence](evidence/final-evidence/README.md): `04-query-editor.png` (live data and "Developed by Özgür Keş"), `01-config-editor-attribution.png`                                           | Done            |
| Source code, `plugin.json` and build scripts                                     | `src/`, `src/plugin.json`, the `package.json` scripts (`build`, `dev`, `typecheck`, `lint`, `test:ci`) with the webpack configuration in `.config/`; `ws-server/` with its `package.json` scripts | Done            |
| Every group member submits the same files separately and names the group members | Team members are listed at the top of the [plugin README](../README.md); Özgür and Furkan each submit the identical package                                                                       | At submission   |
| Dashboard JSON (optional)                                                        | `provisioning/dashboards/smart-parking-dashboard.json` (team dashboard) and [examples/smart-parking-dashboard.json](examples/smart-parking-dashboard.json)                                        | Done            |
| Public GitHub repository (bonus)                                                 | <https://github.com/mrfurkanyilzm-code/mis233-smart-parking-grafana> (public)                                                                                                                     | Done            |
| Demonstration video published on YouTube (+1 bonus)                              | Upload the team video and add its link to the README files                                                                                                                                        | After recording |
| Targeted bonus categories stated in the documentation                            | [Plugin README: Course requirements and targeted bonus categories](../README.md#course-requirements-and-targeted-bonus-categories)                                                                | Done            |

## 2. Preparation (about 5 minutes)

1. Build the server and start Grafana, as described in the [README](../README.md#installation-and-start-up).
   The plugin builds are committed, so the plugins do not need to be built:

   ```bash
   cd ~/Projects/mis233-smart-parking-grafana
   (cd ws-server && npm ci && npm run build)
   docker compose up -d
   ```

   The shared compose file binds Grafana to `127.0.0.1:3000` and provisions the data source and the
   team dashboard. It starts only Grafana: the WebSocket server is a separate process (step 2).

2. Open a **Terminal window** next to the browser: `cd ~/Projects/mis233-smart-parking-grafana/ws-server`.
   Its log lines are part of the demonstration. A second window for
   `curl -s http://127.0.0.1:8080/healthz` is only needed for the full walkthrough (section 5).
3. Browser: open <http://127.0.0.1:3000> (the address verified in all tests) in a clean window. Close
   unrelated tabs and hide bookmarks. Do not show other personal information.
4. Have a dashboard with a **Table** on the data source ready, for example
   [examples/smart-parking-dashboard.json](examples/smart-parking-dashboard.json) imported with
   **Dashboards → New → Import**. The provisioned team dashboard _Istanbul Smart Parking AI &
   Sustainability Command Center_ is used in Furkan's part.
5. Rehearse once, then restart the server so its log starts clean.

## 3. Capturing on macOS

| Task                          | Shortcut                                                                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Screenshot of a selected area | **Cmd + Shift + 4**, then drag                                                                                                                                         |
| Screenshot of one window      | **Cmd + Shift + 4**, then **Space**, then click the window                                                                                                             |
| Screen recording and options  | **Cmd + Shift + 5** → _Record Selected Portion_ or _Record Entire Screen_ → _Options_: choose the microphone for narration, the save location, and _Show Mouse Clicks_ |
| Stop a recording              | the stop button in the menu bar, or **Cmd + Control + Esc**                                                                                                            |

Recordings are saved as `.mov`. QuickTime Player can trim them (**Edit → Trim**) and export at 1080p
(**File → Export As → 1080p**). Use a resolution where text is readable (1440 × 900 or larger). The
finished video must be **between 1 and 2 minutes long**; check the length in QuickTime before
uploading. For the +1 bonus, upload it to YouTube and add the link to the README files. Before
uploading, check every frame for personal information.

## 4. Team video plan (at most 120 seconds)

| Time      | Part                                                                     | Presenter              |
| --------- | ------------------------------------------------------------------------ | ---------------------- |
| 0:00–0:55 | WebSocket server and Urban Mobility data source (details below)          | Özgür Keş              |
| 0:55–1:50 | Team dashboard: Smart Parking AI panel and City KPI panel on this stream | Muhammet Furkan Yılmaz |
| 1:50–1:58 | Closing: both names, MIS 233, "simulated data"                           | Either                 |

The remaining seconds are a safety margin; the total must stay under 2:00. Furkan decides the content
of his part.

### Özgür's part (about 55 seconds)

Set-up before recording: the server is **already running** in the Terminal (`npm start`, the
`server_started` line visible), the browser shows the data source page. Zoom the browser to 110–125 %
so the attribution is readable.

| Time      | Screen                                                                                                                       | Narration (English)                                                                                                                                                        |
| --------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:08 | Terminal with the `server_started` log line, then the browser                                                                | "Hi, I'm Özgür Keş. I built the Urban Mobility WebSocket server and a custom Grafana data source. All the data is simulated."                                              |
| 0:08–0:18 | **Connections → Data sources → OZGUR Urban Mobility**: point at **Developed by Özgür Keş**, click **Test**                   | "This is my data source, developed by Özgür Keş. Test opens a real WebSocket and checks the server's protocol and data contract."                                          |
| 0:18–0:33 | Dashboard → edit the Table panel: **Connected** badge, the seven columns, rows arriving; set District to **Kadıköy**         | "The query editor streams the seven contract fields live, every five seconds. Filtering by district, here Kadıköy, happens on the server, and every message is validated." |
| 0:33–0:50 | Terminal: **Ctrl + C** → badge **Reconnecting**, the last rows stay; `npm start` → badge **Connected** without a page reload | "If I stop the server, the last data stays visible and is marked as stale; nothing is invented. When I restart it, the plugin reconnects automatically."                   |
| 0:50–0:55 | Switch to the team dashboard                                                                                                 | "Next, Furkan's AI and KPI panels analyse this stream."                                                                                                                    |

About 115 words, which fits in 50–55 seconds at a calm pace.

**Timing of the reconnection.** The plugin waits about 1, 2, 4, 8 and 16 seconds between attempts
(±20 %), at most 30 seconds, so attempts come roughly 1, 3, 7, 15 and 31 seconds after the stop.
Restart the server **within about 5 seconds** (type `npm start` right after **Ctrl + C**): in the
final-evidence run the server was down for about 5.5 seconds and the plugin reconnected 1.8 seconds
after the restart (`09-automatic-reconnection.png`). After a longer stop the next attempt can be up
to 30 seconds away. Do not cut the video between the stop and the reconnection.

## 5. Full walkthrough (rehearsal and acceptance check, not for the video)

This longer sequence follows the twelve acceptance criteria of the project brief. Use it to rehearse
and to check the system before recording; it does not fit into the two-minute video.

| #   | Criterion                          | What to do                                                                                                                          | What the viewer sees                                                                                                                                        |
| --- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Plugin loaded                      | **Connections → Data sources**: the provisioned _OZGUR Urban Mobility_; optionally **Add new data source**, search "Urban Mobility" | The plugin with its logo                                                                                                                                    |
| 2   | Full name visible                  | Open the data source settings; later, the query editor                                                                              | "Developed by Özgür Keş" in both editors                                                                                                                    |
| 3   | Save & test checks the real server | Click **Test** (provisioned data source) or **Save & test** (one added by hand)                                                     | Success with server version, protocol `urban-mobility.v1`, contract 1.0.0, 8 facilities, 4 districts, "simulated", round trip; the server logs a connection |
| 4   | WebSocket connection               | Optional: browser developer tools (**Cmd + Option + I**) → _Network_ → _WS_ → the `/v1/stream` connection → _Messages_              | `hello`, `subscribe`, `history`, `observations` messages                                                                                                    |
| 5   | Live observations reach Grafana    | Open the imported dashboard, or a new panel with the Table visualisation and the default query, time range _Last 15 minutes_        | Rows update every 5 s; badge _Connected_                                                                                                                    |
| 6   | District filtering                 | Set District to _Kadıköy_                                                                                                           | Only Kadıköy facilities remain                                                                                                                              |
| 7   | All seven fields                   | Show the table header                                                                                                               | `time`, `district`, `lot_name`, `occupancy_rate`, `traffic_density`, `pm25`, `cruising_minutes`                                                             |
| 8   | Numeric visualisation              | Time series panel with Metric _Parking occupancy_ and the transformation _Partition by values_ on `lot_name`                        | One line per facility, in percent                                                                                                                           |
| 9   | Failures handled transparently     | Press **Ctrl + C** in the server's Terminal                                                                                         | Badge _Reconnecting_; warning "Stale data: connection lost …"; the last data stays visible                                                                  |
| 10  | Recovery                           | `npm start` in the server's Terminal                                                                                                | Badge _Connected_ after a few seconds; the warning disappears; new rows arrive                                                                              |
| 11  | Clean-up after unsubscribing       | Run `curl -s http://127.0.0.1:8080/healthz`, close the panel or switch to Snapshot, wait about 10 s, run it again                   | `liveSubscriptions` decreases, then `clients` reaches 0; the server logs `subscription_removed` and, about 10 s later, `client_disconnected`                |
| 12  | AI panel contract intact           | Open the provisioned team dashboard (both panels query this data source with **Metric = All metrics**)                              | The AI panel's facility cards and forecasts and the KPI panel's city-wide values, computed from the streamed rows                                           |

## 6. Screenshots

The final screenshots of the data source and the server were captured on 2026-12-07 from the real
system and are in [evidence/final-evidence](evidence/final-evidence/README.md). The required
screenshot of the working plugin with the developer's name is `04-query-editor.png`.

| File                               | Content                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------ |
| `01-config-editor-attribution.png` | Config editor with the attribution and the simulated-data notice                     |
| `02-connection-test-success.png`   | Successful **Test** (provisioned data source; **Save & test** for one added by hand) |
| `03-connection-test-failure.png`   | **Test** with the server stopped                                                     |
| `04-query-editor.png`              | Query editor with live data, status badge, retention hint and attribution            |
| `05-live-table-seven-fields.png`   | Table with the seven fields                                                          |
| `06-district-filter-kadikoy.png`   | District filter set to Kadıköy                                                       |
| `07-timeseries-per-facility.png`   | Time series, one line per facility                                                   |
| `08-stale-data-warning.png`        | Stale-data warning while the server is stopped                                       |
| `09-automatic-reconnection.png`    | The same view after the server restart, reconnected without a reload                 |
| `10-light-theme.png`               | Query editor and table in the light theme                                            |
| `11-ws-server-logs.png`            | The server's log lines from the same run                                             |

Still to be captured once the team dashboard's design is final: the provisioned team dashboard with
the AI panel and the KPI panel using this data source.

Screenshots from the development phases, captured from the real system, are in
[evidence](evidence/README.md). They may be reused only for what they actually show.

## 7. Checklist before submitting

- [ ] The video is between 1 and 2 minutes long and its text is readable at 1080p.
- [ ] "Developed by Özgür Keş" is readable in the video.
- [ ] Simulated data is mentioned explicitly.
- [ ] The video shows a real server stop and automatic reconnection, without a cut in between.
- [ ] No passwords, tokens, personal e-mail or unrelated browser tabs are visible.
- [ ] The video is on YouTube and its link is in the README files.
- [ ] Every screenshot and the video come from the current build.
- [ ] Both team members submit the same files, and the team members are named.
