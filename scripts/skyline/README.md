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
| Melbourne | Looking west along the Yarra past Princes Bridge toward Southbank |

Building footprints, water and park boundaries come from [OpenFreeMap](https://openfreemap.org/) / [© OpenMapTiles](https://openmaptiles.org/) / [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL. Elevations use [Mapzen Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). See the public [credits](../../frontend/public/landscape/credits.html).

These are perspective illustrations. Map coverage, simplified tile geometry, inferred heights and coarse terrain limit precision. The renderer uses depth sorting, omits small features and substitutes drawn elevations at selected coordinates for complex landmarks. Façades, gables, trees, light patterns and reflections are stylized. Review both wide and narrow crops when changing a camera or updating map data.

## Photo references

Use these photos to check silhouettes and sightlines when regenerating the artwork. They show comparable angles, sometimes at a different elevation or distance. The camera and the map determine where each landmark appears. Photographs are references only.

| City | What to compare |
| --- | --- |
| San Francisco | [Bay view](https://www.sfchronicle.com/politics/article/How-California-s-political-map-could-change-16613076.php) · Salesforce Tower’s tapered light screen, the sloping roof of 181 Fremont and the Ferry Building clock along the waterfront. |
| Tokyo | [Roppongi view](https://www.songmatin.com/post/tokyocityview) · Azabudai Hills Mori JP Tower in the foreground and Tokyo Tower’s [paint bands](https://en.tokyotower.co.jp/plan/towerpedia/) above the main deck. |
| Osaka | [Castle from the park](https://www.ritocamp.com/entry/327) · Stone base, overlapping gables, flared roofs and dark upper gallery. |
| Hong Kong | [Central from the harbour](https://commons.wikimedia.org/wiki/File:Central_Skyline_with_IFC_building_from_Star_Ferry_in_Victoria_Harbour%2C_Hong_Kong_2.jpg) · The ridge behind Central, The Center’s spire and the [ribs at the top of Two IFC](https://en.wikiarquitectura.com/building/two-international-finance-centre-hong-kong/). |
| Paris | [Montparnasse panorama](https://traveltoeat.com/tour-montparnasse-views-of-paris/) · The Eiffel Tower in front of La Défense. The distant towers need a longer view distance than the foreground rooftops. |
| Amsterdam | [Prinsengracht](https://www.canal-cruise-amsterdam.com/fr/prinsengracht-canal/) · Westermarkt bridge, trees lining the quays and the blue [Westerkerk crown](https://www.amsterdam.nl/stadsarchief/1631-westerkerk-1). |
| Sydney | [Harbour view](https://www.troyh.us/OurMovetoSeattle/Australia/Day%2010/slides/IMG_7751.html) · The Opera House sits to the left of the bridge. Check the [shells and podium](https://ianslaterphotography.com/new-page-54) from the east. |
| Taipei | [Xinyi skyline](https://unsplash.com/photos/city-skyline-under-blue-sky-during-daytime-qhu2nFWqVEU) · The [eight sections of Taipei 101](https://english.gov.taipei/News_Content.aspx?n=96870FBF0C35AC0A&s=99D3DFE5C9A05627), the angular Nan Shan Plaza roof and the far mountain ridge. |
| New York City | [Hudson waterfront](https://unsplash.com/photos/a-sailboat-in-a-body-of-water-in-front-of-a-large-city-cHVcC718TnI) · Brookfield Place’s pyramid and dome in front of the [triangular faces of One World Trade Center](https://www.som.com/projects/one-world-trade-center/). |
| London | [Westminster from across the Thames](https://commons.wikimedia.org/wiki/File:Big-ben-1143631_960_720.jpg) · Elizabeth Tower’s clock and spire, the palace pinnacles and the green bridge railings. |

The renderer estimates the height of generic 5 m building entries in Amsterdam, Tokyo and Paris at 11, 14 and 17 m respectively. This also affects buildings whose actual height is 5 m. The number and spacing of canal trees are illustrative.
