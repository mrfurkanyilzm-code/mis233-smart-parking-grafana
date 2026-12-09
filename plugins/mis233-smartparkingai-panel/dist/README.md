# Smart Parking AI Panel

Developed by Muhammet Furkan Yılmaz for the Boğaziçi University MIS 233 final project.

The panel forecasts facility occupancy from the simulated Urban Mobility data source developed by Özgür Keş. It offers Holt-Winters trend, multivariate ridge regression and a weighted ensemble at 15-, 30- or 60-minute horizons. The chart uses five-minute samples. An optional table shows the component models’ one-step walk-forward errors and ensemble weights.

Use the data source’s All metrics query. The panel requires district and occupancy. Timestamps and facility names identify each series. Traffic and cruising time are used for ridge forecasting. Missing air-quality and cruising data are shown as unavailable. The optional panel demo is disabled by default.

The eco-routing scenario compares the selected facility with the lowest-occupancy forecast. A positive difference in simulated parking search minutes is multiplied by an illustrative 132 g CO₂ per vehicle-minute.
