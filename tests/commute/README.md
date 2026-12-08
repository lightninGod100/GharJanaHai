# Slice 3 commute and amenities

## Hosted Dev checks

The tests require the existing Pune catalog fixtures and the approved hosted Dev project `cbrdkbgfgrricmimeaed`. After applying the Slice 3 migration, load the isolated commute fixtures and run:

```powershell
npx.cmd supabase db query --remote=cbrdkbgfgrricmimeaed --yes --file tests/commute/seed-dev.sql
npx.cmd supabase db query --remote=cbrdkbgfgrricmimeaed --yes --file tests/commute/versioned-refresh.integration.sql
npm.cmd test -- tests/commute/commute.integration.test.ts
npm.cmd run test:e2e -- tests/commute/commute.spec.ts
```

The SQL verification transaction rolls back. Demo times and POIs enrich demo listings only. No PAID routing request is needed for app verification.

## Refresh real commute baselines

The city, neighborhood and office coordinates in the manifest are representative routing points. Verify office road access before publishing measured estimates. The operator runner uses Geoapify's `drive` and `motorcycle` free-flow matrix. The UI describes the home-to-office direction and shows peak time as unavailable. The runtime never calls the paid provider.

Use a signed-in Supabase CLI. Set `GEOAPIFY_API_KEY` in the current operator environment, outside Git. Verify the target project before executing generated SQL.

```powershell
$manifest = Join-Path $env:TEMP 'gjh-route-manifest.json'
$publish = Join-Path $env:TEMP ('gjh-publish-routes-' + [guid]::NewGuid() + '.sql')
npx.cmd supabase db query --remote=cbrdkbgfgrricmimeaed --read-only --output-format=json --file scripts/commute-inputs.sql > $manifest
node --experimental-strip-types scripts/refresh-commutes.ts $manifest $publish
# After reviewing the generated SQL:
npx.cmd supabase db query --remote=cbrdkbgfgrricmimeaed --yes --file $publish
```

The script checks both full matrices before creating a SQL file. A malformed, incomplete or failed request keeps the previous version active. Applying the same generated file twice is safe. Named inputs can be sent as a CLI manifest export or a JSON object with `localities` and `hubs` arrays. A third optional argument provides a deterministic JSON object with `drive` and `motorcycle` Geoapify responses. That mode prepares synthetic Dev-only data. Hosted browser tests use the separate dev fixture SQL with the exact named values.

## Import real OpenStreetMap amenities

Save an OpenStreetMap API or Overpass extract covering a Pune area to a local file. The importer accepts its `elements` array and resolves node coordinates, Overpass centers, or way geometry/nodes. It selects the approved categories, deduplicates by OSM element type and ID, and ignores out-of-bounds locations. Run:

```powershell
$publish = Join-Path $env:TEMP ('gjh-import-pois-' + [guid]::NewGuid() + '.sql')
node --experimental-strip-types scripts/import-pois.ts path-to-osm-extract.json $publish
# After reviewing the generated SQL:
npx.cmd supabase db query --remote=cbrdkbgfgrricmimeaed --yes --file $publish
```

The app shows the nearest amenity per category within 2 km and labels straight-line distances. Keep source extracts out of Git. [OpenStreetMap data license](https://www.openstreetmap.org/copyright) · [Geoapify matrix docs](https://apidocs.geoapify.com/docs/route-matrix/) · [Geoapify attribution requirements](https://www.geoapify.com/pricing/)
