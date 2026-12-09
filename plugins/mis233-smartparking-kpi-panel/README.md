# Smart Parking KPI Panel

Developed by Muhammet Furkan Yılmaz for the Boğaziçi University MIS 233 final project.

The panel uses the newest observation per facility to show average occupancy, warning and critical facility counts, a PM2.5 summary and an illustrative fleet CO₂ estimate. It uses the All metrics query of Özgür Keş’s Urban Mobility data source. Rows need a district and an occupancy value between 0% and 100%. PM2.5 values are averaged where available. The fleet estimate requires cruising times for every facility in the result.

The fleet scenario uses the positive difference between mean and minimum cruising times, multiplied by 132 g CO₂ per vehicle-minute and the configured number of diverted vehicles per hour. The result is converted to kg/h. Both the stream and its estimates are based on simulated data. The optional client-side demo is disabled by default.

See the [project README](../../README.md) for the shared setup and model assumptions.
