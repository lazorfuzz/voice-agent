# Kronik skyline artwork

The app ships the WebP overlays in `frontend/public/landscape/cities`. There are no map requests at runtime. Each overlay leaves the shared lamp and sill visible. The animated cat sits above the whole window.

To regenerate from this directory with Node 22+, npm and curl, run `npm ci` and then `npm run render`. For one city use `node fetch.mjs && node render.mjs tokyo`. Review the images in `out/` and copy the approved files to `../../frontend/public/landscape/cities/`. The first fetch caches the current tile URL and data. Remove the local cache directory for a new snapshot. The initial artwork used OpenFreeMap snapshot `20261214_190122_pt`.

## Geography

Each row in `views.mjs` specifies a virtual camera and a target in WGS84. The bearing puts the target 235 pixels left of center to keep it visible beside the cat on phones. Projected coordinates use local east and north distances and a perspective divide by forward depth. The same camera and deterministic scene geometry are used for all three times of day.

| City | View |
| --- | --- |
| San Francisco | Across the bay to Salesforce Tower and the Transamerica Pyramid |
| Tokyo | From Roppongi toward Tokyo Tower |
| Osaka | Looking east across Osaka Castle Park |
| Hong Kong | From Kowloon across Victoria Harbour to Central |
| Paris | From Montparnasse toward the Eiffel Tower |
| Amsterdam | Along Prinsengracht toward Westerkerk |
| Sydney | Looking west across the harbour toward the Opera House and Harbour Bridge |
| Taipei | From the southeast toward Taipei 101 |
| New York City | Across the Hudson toward One World Trade Center |
| London | Across the Thames toward Elizabeth Tower and Westminster Bridge |
| Montréal | Across the St. Lawrence toward La Grande Roue, downtown and Mount Royal |

Building footprints, water and park boundaries come from [OpenFreeMap](https://openfreemap.org/) / [© OpenMapTiles](https://openmaptiles.org/) / [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL. Elevations use [Mapzen Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). See the public [credits](../../frontend/public/landscape/credits.html).

These are perspective illustrations. Map coverage, simplified tile geometry, inferred heights and coarse terrain limit precision. The renderer uses depth sorting, omits small features and substitutes drawn elevations at selected coordinates for complex landmarks. Façades, gables, trees, light patterns and reflections are stylized. Review both wide and narrow crops when changing a camera or updating map data.
